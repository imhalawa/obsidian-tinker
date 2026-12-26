"""Tinker Python session driver.

Tinker starts this file once per note. It reads one JSON message per line on
stdin and writes one JSON message per line on stdout (see the session feature
for the message format). Every block runs in the same namespace, so
definitions stay for the next block.

Needs Python 3.10 or newer. Uses only the standard library.
"""

import ast
import builtins
import collections
import inspect
import io
import json
import linecache
import os
import re
import sys
import threading
import time
import traceback
import types

# Largest `text/plain` value sent in one message. Longer text is cut.
VALUE_LIMIT = 500_000

# Block code is compiled with this name, so tracebacks name the block.
BLOCK_PREFIX = "<block "

COMPILE_FLAGS = ast.PyCF_ALLOW_TOP_LEVEL_AWAIT

# Printed text waits this long (seconds) for more text, or until it reaches
# the size limit, then goes out as one message. A run flushes it at its end.
OUTPUT_DELAY = 0.05
OUTPUT_LIMIT = 65536


def clip(text):
    if len(text) <= VALUE_LIMIT:
        return text
    return text[:VALUE_LIMIT] + "\n... clipped, %d more characters" % (len(text) - VALUE_LIMIT)


def plain_text(value):
    return {"text/plain": clip(repr(value))}


# Turn a value into a bundle. The first formatter that returns a bundle wins.
# Richer formatters (tables, images) go in front of the plain text one.
FORMATTERS = [plain_text]


def format_value(value):
    for formatter in FORMATTERS:
        bundle = formatter(value)
        if bundle is not None:
            return bundle
    return plain_text(value)


class Protocol:
    """The JSON lines on the original stdin and stdout."""

    def __init__(self, source, sink, notes):
        self.source = source
        self.sink = sink
        self.notes = notes
        self.lock = threading.RLock()

    def send(self, message):
        # ASCII only, so no encoding of the pipe can change a message.
        line = json.dumps(message, ensure_ascii=True, separators=(",", ":")) + "\n"
        with self.lock:
            self.sink.write(line.encode("ascii"))
            self.sink.flush()

    def note(self, text):
        # Notes are for the person who debugs Tinker. They never reach a note.
        with self.lock:
            self.notes.write("tinker python driver: %s\n" % text)
            self.notes.flush()

    def receive(self):
        """Returns the next well-formed message, or None when the pipe closed."""
        while True:
            raw = self.source.readline()
            if raw == b"":
                return None
            line = raw.decode("utf-8", errors="replace").strip()
            if line == "":
                continue
            try:
                message = json.loads(line)
            except (ValueError, RecursionError):
                self.note("ignored a line that is not JSON")
                continue
            if not isinstance(message, dict) or not isinstance(message.get("type"), str):
                self.note("ignored a message without a type")
                continue
            return message


class Output:
    """Collects printed text and sends it as `out` messages, in order.

    Every other message goes through `send`, which flushes first, so output
    never arrives after the message that followed it.
    """

    def __init__(self, protocol):
        self.protocol = protocol
        self.parts = []
        self.size = 0
        self.timer = None

    def write(self, stream, text):
        if text == "":
            return
        with self.protocol.lock:
            if self.parts and self.parts[-1][0] == stream:
                self.parts[-1][1].append(text)
            else:
                self.parts.append((stream, [text]))
            self.size += len(text)
            if self.size >= OUTPUT_LIMIT:
                self.flush()
            elif self.timer is None:
                self.timer = threading.Timer(OUTPUT_DELAY, self.flush)
                self.timer.daemon = True
                self.timer.start()

    def flush(self):
        with self.protocol.lock:
            if self.timer is not None:
                self.timer.cancel()
                self.timer = None
            parts, self.parts, self.size = self.parts, [], 0
            for stream, texts in parts:
                text = "".join(texts)
                for start in range(0, len(text), OUTPUT_LIMIT):
                    chunk = text[start : start + OUTPUT_LIMIT]
                    self.protocol.send({"type": "out", "stream": stream, "text": chunk})

    def send(self, message):
        with self.protocol.lock:
            self.flush()
            self.protocol.send(message)


class OutputStream(io.TextIOBase):
    """Stands in for sys.stdout and sys.stderr while a block runs."""

    encoding = "utf-8"
    errors = "replace"

    def __init__(self, output, stream):
        self.output = output
        self.stream = stream

    def writable(self):
        return True

    def write(self, text):
        if not isinstance(text, str):
            raise TypeError("write() argument must be str, not %s" % type(text).__name__)
        self.output.write(self.stream, text)
        return len(text)

    def flush(self):
        self.output.flush()


class InputStream(io.TextIOBase):
    """Stands in for sys.stdin. Each line comes from an `input` message."""

    encoding = "utf-8"
    errors = "replace"

    def __init__(self, read_line):
        self.read_line = read_line

    def readable(self):
        return True

    def readline(self, size=-1):
        line = self.read_line()
        return "" if line is None else line + "\n"

    def close(self):
        # The exit() and quit() functions close stdin. The pipe stays open.
        pass


class Session:
    def __init__(self, protocol):
        self.protocol = protocol
        self.runs = 0
        self.loop = None
        self.output = Output(protocol)
        sys.stdin = InputStream(self.read_input_line)
        sys.stdout = OutputStream(self.output, "stdout")
        sys.stderr = OutputStream(self.output, "stderr")
        builtins.input = self.input
        module = types.ModuleType("__main__")
        sys.modules["__main__"] = module
        self.namespace = module.__dict__

    def send(self, message):
        self.output.send(message)

    def read_input_line(self):
        """Asks Tinker for a line. Returns None when there will be none."""
        self.send({"type": "need-input"})
        while True:
            message = self.protocol.receive()
            if message is None:
                return None
            if message["type"] == "end-input":
                return None
            if message["type"] == "input" and isinstance(message.get("text"), str):
                return message["text"]
            self.protocol.note("ignored a %r message while waiting for input" % message["type"])

    def input(self, prompt=""):
        if prompt != "":
            sys.stdout.write(str(prompt))
        line = self.read_input_line()
        if line is None:
            raise EOFError("EOF when reading a line")
        return line

    def serve(self):
        self.send({"type": "ready"})
        while True:
            message = self.protocol.receive()
            if message is None:
                self.output.flush()
                return
            if message["type"] == "run":
                self.handle_run(message)
            else:
                self.protocol.note("ignored a %r message outside a run" % message["type"])

    def handle_run(self, message):
        run_id = message.get("id")
        code = message.get("code")
        if not isinstance(run_id, str) or not isinstance(code, str):
            self.protocol.note("ignored a run message without an id and code")
            return
        self.runs += 1
        number = self.runs
        started = time.perf_counter()
        filename = "%s%d>" % (BLOCK_PREFIX, number)
        try:
            self.execute(code, filename)
            ok = True
        except BaseException as error:  # SystemExit and KeyboardInterrupt too
            self.send(describe_error(error, filename))
            ok = False
        elapsed = int((time.perf_counter() - started) * 1000)
        self.send({"type": "done", "id": run_id, "ok": ok, "n": number, "ms": elapsed})

    def execute(self, code, filename):
        # Tracebacks and inspect.getsource read the block from here.
        linecache.cache[filename] = (len(code), None, split_lines(code), filename)
        plan = plan_block(code, filename)
        statements, tail = plan.statements, plan.tail
        # Compile everything first, so a block that does not compile runs nothing.
        steps = []
        if statements.body:
            steps.append(compile(statements, filename, "exec", COMPILE_FLAGS, True))
        if tail is not None:
            steps.append(compile(tail, filename, "eval", COMPILE_FLAGS, True))
        if any(step.co_flags & inspect.CO_COROUTINE for step in steps):
            value = self.event_loop().run_until_complete(self.run_steps_async(steps))
        else:
            value = self.run_steps(steps)
        if plan.help is not None:
            text = describe(plan.help.subject, value, plan.help.detailed)
            self.send({"type": "value", "bundle": {"text/plain": clip(text)}})
        elif tail is not None and value is not None and not plan.hidden:
            self.namespace["_"] = value
            self.send({"type": "value", "bundle": format_value(value)})

    def run_steps(self, steps):
        value = None
        for step in steps:
            value = eval(step, self.namespace)
        return value

    async def run_steps_async(self, steps):
        # One coroutine for the whole block, so every step sees the running loop.
        value = None
        for step in steps:
            value = eval(step, self.namespace)
            if step.co_flags & inspect.CO_COROUTINE:
                value = await value
        return value

    def event_loop(self):
        import asyncio

        if self.loop is None:
            self.loop = asyncio.new_event_loop()
        # A block may have run asyncio.run, which unsets the current loop.
        asyncio.set_event_loop(self.loop)
        return self.loop


def has_trailing_semicolon(code):
    import tokenize

    ignored = {
        tokenize.NEWLINE,
        tokenize.NL,
        tokenize.COMMENT,
        tokenize.ENDMARKER,
        tokenize.INDENT,
        tokenize.DEDENT,
    }
    last = None
    try:
        for token in tokenize.generate_tokens(io.StringIO(code).readline):
            if token.type not in ignored:
                last = token
    except (tokenize.TokenError, SyntaxError):
        return False
    return last is not None and last.string == ";"


# `subject` is the text before the question mark, `detailed` is true for `??`.
HelpRequest = collections.namedtuple("HelpRequest", "subject detailed")

# What to run for a block. `tail` is the expression whose value is shown.
# When `help` is set, `tail` is the thing to describe.
Plan = collections.namedtuple("Plan", "statements tail hidden help")


def plan_block(code, filename):
    """Splits a block into statements and a last expression, as a REPL does."""
    try:
        tree = ast.parse(code, filename)
    except SyntaxError:
        planned = plan_help(code, filename)
        if planned is None:
            raise
        return planned
    tail = None
    hidden = False
    if tree.body and isinstance(tree.body[-1], ast.Expr):
        tail = ast.Expression(tree.body.pop().value)
        hidden = has_trailing_semicolon(code)
    return Plan(tree, tail, hidden, None)


def plan_help(code, filename):
    """Reads a block that ends with `name?` or `name??`. Returns None for any other block.

    Only a block that is not valid Python gets here, so a valid block is never
    read as anything but Python.
    """
    lines = code.rstrip().split("\n")
    last = lines[-1]
    marks = len(last) - len(last.rstrip("?"))
    subject = last[: len(last) - marks].strip()
    if marks not in (1, 2) or subject == "" or last[0].isspace():
        return None
    try:
        head = ast.parse("\n".join(lines[:-1]), filename)
        target = ast.parse(subject, filename, "eval")
    except SyntaxError:
        return None
    # Keep the real line numbers, so an error points at the question.
    ast.increment_lineno(target, len(lines) - 1)
    return Plan(head, target, False, HelpRequest(subject, marks == 2))


def describe(subject, value, detailed):
    """The text for `subject?`: signature, type and docstring. `??` adds the source."""
    parts = []
    try:
        parts.append("Signature: %s%s" % (subject, inspect.signature(value)))
    except (TypeError, ValueError):
        pass
    parts.append("Type: %s" % type(value).__name__)
    parts.append("Docstring:\n%s" % (inspect.getdoc(value) or "<no docstring>"))
    if detailed:
        try:
            parts.append("Source:\n%s" % inspect.getsource(value).rstrip())
        except (OSError, TypeError):
            parts.append("Source: not available")
    return "\n".join(parts)


def describe_error(error, filename):
    """Builds the error message. Shows the user's frames and hides the driver's."""
    tb = error.__traceback__
    # Frames before the first block frame belong to the driver or to asyncio.
    while tb is not None and not tb.tb_frame.f_code.co_filename.startswith(BLOCK_PREFIX):
        tb = tb.tb_next
    line = None
    frame = tb
    while frame is not None:
        if frame.tb_frame.f_code.co_filename == filename:
            line = frame.tb_lineno
        frame = frame.tb_next
    if line is None and isinstance(error, SyntaxError) and error.filename == filename:
        line = error.lineno
    text = "".join(traceback.format_exception(error.with_traceback(tb))).rstrip("\n")
    message = {"type": "error", "kind": type(error).__name__, "text": text}
    if isinstance(line, int):
        message["line"] = line
    return message


THREAD_GRACE_SECONDS = 1.0


def split_lines(code):
    """Split like Python numbers lines: only on \\n, \\r\\n and \\r, keeping the endings."""
    return re.findall(r"[^\r\n]*(?:\r\n|\r|\n)|[^\r\n]+", code)


def main():
    # Imports in a block should find files in the working folder, as in a REPL.
    # Compare real, case-normalized paths: the folder may be a symlink or differently cased.
    here = os.path.dirname(os.path.realpath(__file__)) if "__file__" in globals() else None
    if (
        sys.path
        and here is not None
        and sys.path[0] != ""
        and os.path.normcase(os.path.realpath(sys.path[0])) == os.path.normcase(here)
    ):
        sys.path[0] = ""
    protocol = Protocol(sys.stdin.buffer, sys.stdout.buffer, sys.stderr)
    session = Session(protocol)
    try:
        session.serve()
        # Give short background threads a moment to print, then stop waiting.
        deadline = time.monotonic() + THREAD_GRACE_SECONDS
        for thread in threading.enumerate():
            if thread is not threading.current_thread() and not thread.daemon:
                thread.join(max(0.0, deadline - time.monotonic()))
        session.output.flush()
    except BrokenPipeError:
        # Tinker went away. There is nobody left to tell.
        pass
    # A thread a block started would keep the process alive after Tinker left.
    for stream in (sys.__stdout__, sys.__stderr__):
        try:
            stream.flush()
        except Exception:
            pass
    os._exit(0)


if __name__ == "__main__":
    main()
