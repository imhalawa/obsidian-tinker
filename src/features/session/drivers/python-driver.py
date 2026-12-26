"""Tinker Python session driver.

Tinker starts this file once per note. It reads one JSON message per line on
stdin and writes one JSON message per line on stdout (see the session feature
for the message format). Every block runs in the same namespace, so
definitions stay for the next block.

Needs Python 3.10 or newer. Uses only the standard library.
"""

import ast
import builtins
import codecs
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

# Writes that skip sys.stdout (child processes, os.write, C code) land on file
# descriptors 1 and 2. Tinker points both at a pipe that a thread reads.
# Before a Python-level write, the driver makes sure that pipe is read up to
# now, unless the last write was this recent (seconds). A tight print loop
# then costs nothing, and a print after a child process stays in order.
FENCE_GAP = 0.0005
# The longest the driver waits for the reading thread, so it never hangs.
FENCE_TIMEOUT = 2.0
# After a run that had such output, `done` waits until the pipe was quiet for
# this long (seconds), and at most SETTLE_LIMIT.
SETTLE_QUIET = 0.03
SETTLE_LIMIT = 0.2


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


class FdCapture:
    """Catches what bypasses sys.stdout and reaches file descriptors 1 and 2.

    That is output of child processes, os.write(1, ...), os.system, C
    extensions and sys.__stdout__. Without this it would share the protocol
    pipe and could glue itself onto a JSON line.

    `start` keeps the protocol pipes on duplicates of descriptors 0, 1 and 2,
    so nothing the user runs can write to or read from them. The duplicates
    are not inheritable, so child processes never get them. Descriptor 0 then
    points at the null device, so a child that reads stdin gets an end of file
    and cannot eat a protocol message. Descriptors 1 and 2 point at a new
    pipe. A daemon thread reads it and passes the text on as stdout.
    The two streams cannot be told apart on this pipe.

    Limits. A raw `os.write` next to a `print` can still be reordered: the
    print waits for the pipe, but only when the last Python-level write was
    not just before, and the OS may deliver the two in either order. Late
    output of background threads or child processes that outlive a block
    lands in whatever block runs when it arrives.
    """

    def __init__(self):
        self.output = None
        self.reader_fd = None
        self.writer_fd = None
        self.alive = False
        self.received = 0
        self.last_write = 0.0
        self.fence_lock = threading.Lock()
        self.fence_seen = threading.Event()
        # No text a program prints can hold this by accident.
        self.marker = b"\x00\x1btinker-fence-" + os.urandom(8).hex().encode("ascii") + b"\x00"
        self.decoder = codecs.getincrementaldecoder("utf-8")(errors="replace")

    def start(self):
        """Returns the protocol source, sink and the notes file. Call `attach` next."""
        for stream in (sys.__stdout__, sys.__stderr__):
            self.flush_stream(stream)
        source = os.fdopen(os.dup(0), "rb")
        sink = os.fdopen(os.dup(1), "wb")
        notes = os.fdopen(os.dup(2), "w", encoding="utf-8", errors="replace")
        self.reader_fd, self.writer_fd = os.pipe()
        os.dup2(self.writer_fd, 1)
        os.dup2(self.writer_fd, 2)
        empty_fd = os.open(os.devnull, os.O_RDONLY)
        os.dup2(empty_fd, 0)
        os.close(empty_fd)
        return source, sink, notes

    def attach(self, output):
        self.output = output
        self.alive = True
        thread = threading.Thread(target=self.read_loop, name="tinker-capture", daemon=True)
        thread.start()

    @staticmethod
    def flush_stream(stream):
        try:
            if stream is not None:
                stream.flush()
        except Exception:
            pass

    def read_loop(self):
        pending = b""
        try:
            while True:
                data = os.read(self.reader_fd, 65536)
                if data == b"":
                    break
                pending += data
                while True:
                    index = pending.find(self.marker)
                    if index < 0:
                        break
                    self.emit(pending[:index])
                    pending = pending[index + len(self.marker) :]
                    self.fence_seen.set()
                # Keep a tail that might be the start of a marker.
                keep = 0
                for size in range(min(len(self.marker) - 1, len(pending)), 0, -1):
                    if pending.endswith(self.marker[:size]):
                        keep = size
                        break
                self.emit(pending[: len(pending) - keep])
                pending = pending[len(pending) - keep :]
        except BaseException as error:
            # Writers must never block on a full pipe, so keep reading it.
            self.alive = False
            self.fence_seen.set()
            self.drain(error)
        finally:
            self.alive = False
            self.fence_seen.set()

    def drain(self, error):
        if self.output is not None:
            try:
                self.output.protocol.note(
                    "output capture stopped (%s: %s); output that skips print is lost"
                    % (type(error).__name__, error)
                )
            except BaseException:
                pass
        try:
            while os.read(self.reader_fd, 65536) != b"":
                pass
        except BaseException:
            pass

    def emit(self, data):
        if data == b"":
            return
        self.received += len(data)
        text = self.decoder.decode(data)
        if sys.platform == "win32":
            # Children write text-mode line ends on Windows. Python-level prints use "\n".
            text = text.replace("\r\n", "\n")
        if text != "":
            self.output.add("stdout", text)

    def fence(self, force=False):
        """Returns when everything written to the pipe before now was passed on."""
        # perf_counter: time.monotonic ticks every 15 ms on Windows before Python 3.13.
        now = time.perf_counter()
        recent = now - self.last_write < FENCE_GAP
        self.last_write = now
        if not self.alive or (recent and not force):
            return
        for stream in (sys.__stdout__, sys.__stderr__):
            self.flush_stream(stream)
        with self.fence_lock:
            self.fence_seen.clear()
            try:
                os.write(self.writer_fd, self.marker)
            except OSError:
                return
            # On a timeout the reader may only be slow. It clears `alive` itself if it died.
            self.fence_seen.wait(FENCE_TIMEOUT)

    def settle(self, received_before):
        """Waits for output of a child that just ended, up to a short limit."""
        self.fence(force=True)
        if self.received == received_before:
            return
        deadline = time.monotonic() + SETTLE_LIMIT
        seen = self.received
        while self.alive and time.monotonic() < deadline:
            time.sleep(SETTLE_QUIET)
            self.fence(force=True)
            if self.received == seen:
                break
            seen = self.received


class Output:
    """Collects printed text and sends it as `out` messages, in order.

    Every other message goes through `send`, which flushes first, so output
    never arrives after the message that followed it.
    """

    def __init__(self, protocol, capture=None):
        self.protocol = protocol
        self.capture = capture
        self.parts = []
        self.size = 0
        self.timer = None

    def write(self, stream, text):
        if text == "":
            return
        if self.capture is not None:
            self.capture.fence()
        self.add(stream, text)

    def add(self, stream, text):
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
        # Wait for the capture thread before the lock: it needs the lock to pass text on.
        if self.capture is not None:
            self.capture.fence(force=True)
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
    def __init__(self, protocol, capture=None):
        self.protocol = protocol
        self.capture = capture
        self.runs = 0
        self.loop = None
        self.output = Output(protocol, capture)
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
                self.finish()
                return
            if message["type"] == "run":
                self.handle_run(message)
            else:
                self.protocol.note("ignored a %r message outside a run" % message["type"])

    def finish(self):
        """Sends all text that is still waiting."""
        if self.capture is not None:
            self.capture.settle(self.capture.received)
        self.output.flush()

    def handle_run(self, message):
        run_id = message.get("id")
        code = message.get("code")
        if not isinstance(run_id, str) or not isinstance(code, str):
            self.protocol.note("ignored a run message without an id and code")
            return
        self.runs += 1
        number = self.runs
        started = time.perf_counter()
        received_before = self.capture.received if self.capture is not None else 0
        filename = "%s%d>" % (BLOCK_PREFIX, number)
        try:
            self.execute(code, filename)
            ok = True
        except BaseException as error:  # SystemExit and KeyboardInterrupt too
            self.send(describe_error(error, filename))
            ok = False
        if self.capture is not None:
            # Output of a child that just ended must come before `done`.
            self.capture.settle(received_before)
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
    capture = FdCapture()
    source, sink, notes = capture.start()
    protocol = Protocol(source, sink, notes)
    session = Session(protocol, capture)
    capture.attach(session.output)
    try:
        session.serve()
        # Give short background threads a moment to print, then stop waiting.
        deadline = time.monotonic() + THREAD_GRACE_SECONDS
        for thread in threading.enumerate():
            if thread is not threading.current_thread() and not thread.daemon:
                thread.join(max(0.0, deadline - time.monotonic()))
        session.finish()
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
