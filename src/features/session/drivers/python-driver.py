"""Tinker Python session driver.

Tinker starts this file once per note. It reads one JSON message per line on
stdin and writes one JSON message per line on stdout (see the session feature
for the message format). Every block runs in the same namespace, so
definitions stay for the next block.

Needs Python 3.10 or newer. Uses only the standard library.
"""

import ast
import base64
import builtins
import codecs
import collections
import gc
import inspect
import io
import itertools
import json
import linecache
import os
import queue
import re
import signal
import sys
import threading
import time
import timeit
import traceback
import types
import warnings

# Largest `text/plain` value sent in one message. Longer text is cut.
VALUE_LIMIT = 500_000

# Longest error text sent in one message. Longer text is cut.
ERROR_LIMIT = 200_000

# Block code is compiled with this name, so tracebacks name the block.
BLOCK_PREFIX = "<block "

COMPILE_FLAGS = ast.PyCF_ALLOW_TOP_LEVEL_AWAIT

# %timeit repeats its loop, longer each time, until one pass takes
# this long (seconds). Then it keeps the best of this many passes.
TIMEIT_MINIMUM = 0.2
TIMEIT_RUNS = 5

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

# The main thread waits for messages in steps this long (seconds). A wait with
# no limit cannot be broken by a signal on Windows, so an interrupt would
# arrive late or never. POSIX gets the same loop, so there is one code path.
WAIT_STEP = 0.05


# One item of a rich bundle (an image, a table) over this size is dropped,
# and so is the largest item while all items together are over the total.
# Sizes count the characters of the item as sent. A message may have 8 Mi
# characters, so the total leaves room for the rest of the message.
ITEM_LIMIT = 4 * 1024 * 1024
TOTAL_LIMIT = 7 * 1024 * 1024

# Methods an object can have to show itself richly, and the type each makes.
RICH_METHODS = [
    ("_repr_html_", "text/html"),
    ("_repr_png_", "image/png"),
    ("_repr_jpeg_", "image/jpeg"),
    ("_repr_svg_", "image/svg+xml"),
    ("_repr_latex_", "text/latex"),
    ("_repr_markdown_", "text/markdown"),
    ("_repr_json_", "application/json"),
]


# A bundle keeps only these types, and at most this many. Anything else a
# value offers is dropped without a word.
MIME_ALLOWLIST = (
    "text/plain",
    "text/html",
    "text/markdown",
    "text/latex",
    "application/json",
    "image/png",
    "image/jpeg",
    "image/svg+xml",
)
MAX_BUNDLE_KEYS = 10

# A clear that waits (clear_output(wait=True)) goes out before one of these.
CLEARED_BY = ("value", "show", "error")


def clip(text):
    if len(text) <= VALUE_LIMIT:
        return text
    return text[:VALUE_LIMIT] + "\n... clipped, %d more characters" % (len(text) - VALUE_LIMIT)


def clip_error(text):
    if len(text) <= ERROR_LIMIT:
        return text
    return text[:ERROR_LIMIT] + "\n... (clipped)"


def plain_text(value):
    return {"text/plain": clip(repr(value))}


def rich_item(mime, data):
    """Turns what a rich method returned into text. Returns None for nothing usable."""
    if data is None:
        return None
    if isinstance(data, (bytes, bytearray)):
        if mime.startswith("image/") and mime != "image/svg+xml":
            return base64.b64encode(bytes(data)).decode("ascii")
        return bytes(data).decode("utf-8", errors="replace")
    if isinstance(data, str):
        return data
    try:
        return json.dumps(data)
    except (TypeError, ValueError):
        return None


def call_rich_method(value, name, *arguments, **keywords):
    """Calls a method found on the type, so an object that answers every name is not trusted."""
    method = getattr(type(value), name, None)
    if method is None or not callable(method):
        return None
    try:
        return getattr(value, name)(*arguments, **keywords)
    except Exception:
        return None


def mime_bundle_of(value):
    result = call_rich_method(value, "_repr_mimebundle_", include=None, exclude=None)
    if isinstance(result, tuple) and result:
        result = result[0]
    return result if isinstance(result, dict) else {}


def rich_text(value):
    """Returns a bundle with the rich forms of a value, or None if it has none."""
    if isinstance(value, type):
        return None
    bundle = {}
    for mime, data in mime_bundle_of(value).items():
        item = rich_item(mime, data) if mime in MIME_ALLOWLIST else None
        if item is not None:
            bundle[mime] = item
    for name, mime in RICH_METHODS:
        if mime not in bundle and mime in MIME_ALLOWLIST:
            item = rich_item(mime, call_rich_method(value, name))
            if item is not None:
                bundle[mime] = item
    if not bundle:
        return None
    if "text/plain" in bundle:
        bundle["text/plain"] = clip(bundle["text/plain"])
    else:
        bundle.update(plain_text(value))
    others = [mime for mime in bundle if mime != "text/plain"]
    return {mime: bundle[mime] for mime in others[: MAX_BUNDLE_KEYS - 1] + ["text/plain"]}


# Turn a value into a bundle. The first formatter that returns a bundle wins.
# Richer formatters (tables, images) go in front of the plain text one.
FORMATTERS = [rich_text, plain_text]


def format_value(value):
    for formatter in FORMATTERS:
        bundle = formatter(value)
        if bundle is not None:
            return bundle
    return plain_text(value)


def fit_bundle(bundle):
    """Drops items that are too big. Returns the bundle and a note for each item dropped."""
    sizes = {mime: len(json.dumps(item)) for mime, item in bundle.items()}
    fitted = dict(bundle)
    notes = []

    def drop(mime, reason):
        notes.append("tinker: left out %s output of %.1f MiB, %s\n" % (mime, sizes[mime] / 1048576, reason))
        del fitted[mime]

    for mime in bundle:
        if sizes[mime] > ITEM_LIMIT:
            drop(mime, "over the limit of 4 MiB")
    while fitted and sum(sizes[mime] for mime in fitted) > TOTAL_LIMIT:
        drop(max(fitted, key=lambda mime: sizes[mime]), "too big together with the rest")
    return fitted, notes


class InterruptGate:
    """Turns an interrupt into a KeyboardInterrupt in the main thread, while a block runs.

    The `interrupt` message is read by another thread, which calls `request`.
    That raises SIGINT, and the handler `on_signal` runs in the main thread,
    the one that runs the block. This also wakes a main thread that sleeps
    (time.sleep, the asyncio loop). `_thread.interrupt_main` does not.
    On POSIX the signal is aimed at the main thread with pthread_kill. On
    Windows signal.raise_signal is the route: its C handler sets the event
    that a sleeping main thread waits on.

    Outside a block a SIGINT is ignored, from Tinker or from anywhere else.
    A signal that is still on its way when its block ends is ignored too, and
    so is one meant for an earlier block.
    """

    def __init__(self):
        # The number of the block that runs now, or None.
        self.active = None
        # The block an `interrupt` message was meant for, or None for a signal from elsewhere.
        self.expected = None
        # While the main thread is in code that must not stop halfway, a signal waits.
        self.depth = 0
        self.deferred = False
        self.main_ident = threading.get_ident()

    def install(self):
        """Call from the main thread. Replaces a SIGINT that was ignored or set to the default."""
        signal.signal(signal.SIGINT, self.on_signal)

    def start(self, number):
        self.expected = None
        self.deferred = False
        self.active = number

    def stop(self):
        self.active = None
        self.expected = None
        self.deferred = False

    def request(self):
        """Called by the reader thread. Returns False when no block runs."""
        number = self.active
        if number is None:
            return False
        self.expected = number
        if hasattr(signal, "pthread_kill"):
            # POSIX: a signal raised in this thread would not wake a main thread that
            # sleeps in a system call. Aim it at the main thread.
            signal.pthread_kill(self.main_ident, signal.SIGINT)
        else:
            # Windows: the C signal handler sets the event that time.sleep and
            # the asyncio loop wait on, whichever thread raises the signal.
            signal.raise_signal(signal.SIGINT)
        return True

    def on_signal(self, signum, frame):
        active = self.active
        if active is None:
            return
        if self.expected is not None and self.expected != active:
            self.expected = None
            return
        if self.depth > 0:
            self.deferred = True
            return
        self.expected = None
        raise KeyboardInterrupt

    def __enter__(self):
        # Only the main thread can be stopped, so only its sections count.
        if threading.get_ident() == self.main_ident:
            self.depth += 1
        return self

    def __exit__(self, exc_type, exc, tb):
        if threading.get_ident() != self.main_ident:
            return False
        self.depth -= 1
        if self.depth == 0 and self.deferred:
            self.deferred = False
            if exc_type is None and self.active is not None:
                self.expected = None
                raise KeyboardInterrupt
        return False


class Protocol:
    """The JSON lines on the original stdin and stdout.

    A thread reads stdin all the time, so an `interrupt` is heard while a block
    runs. It puts every other message in a queue, and `receive` reads that.
    """

    def __init__(self, source, sink, notes, gate=None):
        self.source = source
        self.sink = sink
        self.notes = notes
        self.gate = gate if gate is not None else InterruptGate()
        self.lock = threading.RLock()
        self.inbox = queue.Queue()
        self.closed = False

    def send(self, message):
        # ASCII only, so no encoding of the pipe can change a message.
        line = json.dumps(message, ensure_ascii=True, separators=(",", ":")) + "\n"
        # A line is written whole, so an interrupt never leaves half of one on the pipe.
        with self.gate, self.lock:
            self.sink.write(line.encode("ascii"))
            self.sink.flush()

    def note(self, text):
        # Notes are for the person who debugs Tinker. They never reach a note.
        with self.lock:
            self.notes.write("tinker python driver: %s\n" % text)
            self.notes.flush()

    def start_reader(self):
        thread = threading.Thread(target=self.read_loop, name="tinker-protocol", daemon=True)
        thread.start()

    def read_loop(self):
        try:
            while True:
                message = self.read_message()
                if message is None:
                    break
                if message["type"] == "interrupt":
                    # With no block running there is nothing to stop. It is ignored.
                    self.gate.request()
                    continue
                self.inbox.put(message)
        except BaseException:
            # The pipe broke. It is the same as Tinker closing it.
            pass
        finally:
            self.inbox.put(None)

    def receive(self):
        """Returns the next message from the reader thread, or None when the pipe closed."""
        while not self.closed:
            try:
                message = self.inbox.get(timeout=WAIT_STEP)
            except queue.Empty:
                continue
            if message is None:
                self.closed = True
            return message
        return None

    def read_message(self):
        """Reads the next well-formed message from stdin, or None when the pipe closed."""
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


WINDOWS_STANDARD_HANDLES = {"input": -10, "output": -11, "error": -12}


def set_windows_standard_handle(kind, fd):
    """On Windows, makes the Win32 standard handle of `kind` follow descriptor `fd`.

    `os.dup2` changes the C runtime descriptors only. A child process that
    takes the Win32 handles (a native program, a C extension) would still
    reach the old pipes, among them the protocol. Any failure is ignored: the
    descriptors are already redirected, and this is a second line of defence.
    Written without a Windows machine to run it on.
    """
    if sys.platform != "win32":
        return
    try:
        import ctypes
        import msvcrt

        kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
        kernel32.SetStdHandle.argtypes = [ctypes.c_uint32, ctypes.c_void_p]
        kernel32.SetStdHandle.restype = ctypes.c_int
        kernel32.SetStdHandle(WINDOWS_STANDARD_HANDLES[kind] & 0xFFFFFFFF, msvcrt.get_osfhandle(fd))
    except BaseException:
        pass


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
        for kind, fd in (("input", 0), ("output", 1), ("error", 2)):
            set_windows_standard_handle(kind, fd)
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
        self.clear_waiting = False

    def write(self, stream, text):
        if text == "":
            return
        if self.capture is not None:
            self.capture.fence()
        self.add(stream, text)

    def add(self, stream, text):
        with self.protocol.lock:
            self.send_waiting_clear()
            if self.parts and self.parts[-1][0] == stream:
                self.parts[-1][1].append(text)
            else:
                self.parts.append((stream, [text]))
            self.size += len(text)
            if self.size >= OUTPUT_LIMIT:
                self.flush()
            elif self.timer is None:
                timer = threading.Timer(OUTPUT_DELAY, self.flush)
                timer.daemon = True
                timer.start()
                self.timer = timer

    def flush(self):
        # Text taken from the buffer is sent whole: an interrupt waits until it is out.
        with self.protocol.gate, self.protocol.lock:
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
            if message["type"] in CLEARED_BY:
                self.send_waiting_clear()
            self.protocol.send(message)

    def clear(self, wait):
        """Asks Tinker to clear the output. With `wait`, only when new output comes."""
        if wait:
            self.clear_waiting = True
        else:
            self.send({"type": "clear"})

    def send_waiting_clear(self):
        with self.protocol.lock:
            if self.clear_waiting:
                self.clear_waiting = False
                self.flush()
                self.protocol.send({"type": "clear"})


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
        self.gate = protocol.gate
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
        self.namespace["display"] = self.display
        self.namespace["clear_output"] = self.clear_output

    def send(self, message):
        self.output.send(message)

    def send_bundle(self, kind, bundle):
        """Sends a `value` or `show` message. Items that are too big are left out, with a note."""
        bundle, notes = fit_bundle(bundle)
        for note in notes:
            self.output.write("stderr", note)
        self.send({"type": kind, "bundle": bundle})

    def display(self, *values):
        """Shows each value now, richly if it can, without making it the value of the block."""
        for value in values:
            self.send_bundle("show", format_value(value))

    def clear_output(self, wait=False):
        """Clears the output of the block so far."""
        self.output.clear(wait)

    def show_figures(self):
        """Shows the open matplotlib figures as images, then closes them, as inline does."""
        pyplot = sys.modules.get("matplotlib.pyplot")
        if pyplot is None:
            return
        try:
            for number in pyplot.get_fignums():
                figure = pyplot.figure(number)
                if not (figure.axes or figure.texts or figure.images):
                    continue
                buffer = io.BytesIO()
                figure.savefig(buffer, format="png", bbox_inches="tight")
                bundle = {"image/png": base64.b64encode(buffer.getvalue()).decode("ascii")}
                bundle.update(plain_text(figure))
                self.send_bundle("show", bundle)
        except Exception as error:
            self.output.write("stderr", "tinker: could not draw a figure: %s\n" % error)
        finally:
            try:
                pyplot.close("all")
            except Exception:
                pass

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
        self.protocol.start_reader()
        self.send({"type": "ready"})
        while True:
            try:
                message = self.protocol.receive()
                if message is None:
                    self.finish()
                    return
                if message["type"] == "run":
                    self.handle_run(message)
                else:
                    self.protocol.note("ignored a %r message outside a run" % message["type"])
            except KeyboardInterrupt:
                # A late signal must never end the driver.
                self.shut_gate()
                self.protocol.note("ignored an interrupt outside a block")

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
        # A clear that waited in an earlier run must not wipe this run's first output.
        self.output.clear_waiting = False
        self.runs += 1
        number = self.runs
        started = time.perf_counter()
        received_before = self.capture.received if self.capture is not None else 0
        filename = "%s%d>" % (BLOCK_PREFIX, number)
        try:
            error = self.run_block(code, filename, number)
        except KeyboardInterrupt as late:
            # It landed after the block ended, before the gate was shut.
            error = late
        finally:
            self.shut_gate()
        ok = error is None
        if error is not None:
            self.send(describe_error(error, filename))
        self.show_figures()
        if self.capture is not None:
            # Output of a child that just ended must come before `done`.
            self.capture.settle(received_before)
        elapsed = int((time.perf_counter() - started) * 1000)
        self.send({"type": "done", "id": run_id, "ok": ok, "n": number, "ms": elapsed})

    def run_block(self, code, filename, number):
        """Runs a block. Returns what ended it, or None. The gate is shut when this returns."""
        error = None
        try:
            # An interrupt may raise anywhere between start and stop, so both are inside this try.
            self.gate.start(number)
            self.execute(code, filename)
        except BaseException as caught:  # SystemExit and KeyboardInterrupt too
            error = caught
        finally:
            self.gate.stop()
        return error

    def shut_gate(self):
        """Makes sure the gate is shut, even if one more interrupt lands while it closes."""
        while True:
            try:
                self.gate.stop()
                return
            except KeyboardInterrupt:
                continue

    def execute(self, code, filename):
        # Tracebacks and inspect.getsource read the block from here.
        linecache.cache[filename] = (len(code), None, split_lines(code), filename)
        plan = plan_block(code, filename)
        tail = plan.tail
        # Compile everything first, so a block that does not compile runs nothing.
        steps = compile_steps(plan.statements, tail, filename, COMPILE_FLAGS)
        magic_run = self.prepare_magic(plan.magic, filename) if plan.magic else None
        magic_value = magic_run() if magic_run else None
        if any(step.co_flags & inspect.CO_COROUTINE for step in steps):
            value = self.run_async(steps)
        else:
            value = self.run_steps(steps)
        if plan.help is not None:
            text = describe(plan.help.subject, value, plan.help.detailed)
            self.send_bundle("value", {"text/plain": clip(text)})
        elif tail is not None and value is not None and not plan.hidden:
            self.namespace["_"] = value
            self.send_bundle("value", format_value(value))
        elif tail is None and magic_value is not None and not plan.magic.hidden:
            self.namespace["_"] = magic_value
            self.send_bundle("value", format_value(magic_value))

    def prepare_magic(self, magic, filename):
        """Compiles a %time or %timeit line. Returns what runs it, which returns its value."""
        if magic.name == "timeit":
            scope = {}
            exec(compile(timeit_function(magic), filename, "exec", 0, True), self.namespace, scope)
            return lambda: self.run_timeit(scope["tinker_timeit"])
        steps = compile_steps(magic.statements, magic.tail, filename, 0)
        return lambda: self.run_time(steps)

    def run_time(self, steps):
        started = time.perf_counter()
        value = self.run_steps(steps)
        elapsed = time.perf_counter() - started
        self.output.write("stdout", "Wall time: %s\n" % format_duration(elapsed))
        return value

    def run_timeit(self, inner):
        """Runs the loop for 1, 2, 5, 10, 20 ... times until it takes 0.2 s, then keeps the best of 5."""
        was_enabled = gc.isenabled()
        gc.disable()
        try:
            loops = 1
            while True:
                best = inner(itertools.repeat(None, loops), time.perf_counter)
                if best >= TIMEIT_MINIMUM:
                    break
                loops = next_loop_count(loops)
            for _ in range(TIMEIT_RUNS - 1):
                best = min(best, inner(itertools.repeat(None, loops), time.perf_counter))
        finally:
            if was_enabled:
                gc.enable()
        text = "%d loops, best of %d: %s per loop\n" % (loops, TIMEIT_RUNS, format_duration(best / loops))
        self.output.write("stdout", text)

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

    def run_async(self, steps):
        loop = self.event_loop()
        task = loop.create_task(self.run_steps_async(steps))
        try:
            return loop.run_until_complete(task)
        except KeyboardInterrupt as interrupt:
            waiting = None if task.done() else waiting_traceback(task)
            self.cancel_task(loop, task)
            self.retrieve_exception(task)
            if waiting is not None:
                # The interrupt came in the loop. Show where the block was waiting.
                raise interrupt.with_traceback(waiting)
            raise

    def cancel_task(self, loop, task):
        """Stops a block that was interrupted while it waited, or it would go on during the next run."""
        import asyncio

        if not task.done():
            task.cancel()
            try:
                loop.run_until_complete(task)
            except asyncio.CancelledError:
                pass
            except BaseException:
                # The block caught the cancellation, or a second interrupt came.
                pass
        if not task.done():
            # Leave this loop and its stuck task behind. The next run gets a new loop.
            self.loop = None

    @staticmethod
    def retrieve_exception(task):
        """Marks the exception of a finished task as seen, or asyncio would complain about it later."""
        if task.done() and not task.cancelled():
            task.exception()

    def event_loop(self):
        import asyncio

        if self.loop is None:
            self.loop = asyncio.new_event_loop()
        # A block may have run asyncio.run, which unsets the current loop.
        asyncio.set_event_loop(self.loop)
        return self.loop


def waiting_traceback(task):
    """Builds a traceback for a task that waits: its coroutines, from the outermost to where it waits."""
    frames = []
    awaited = task.get_coro()
    while awaited is not None:
        frame = getattr(awaited, "cr_frame", None) or getattr(awaited, "gi_frame", None)
        if frame is None:
            break
        frames.append(frame)
        awaited = getattr(awaited, "cr_await", None) or getattr(awaited, "gi_yieldfrom", None)
    result = None
    for frame in reversed(frames):
        result = types.TracebackType(result, frame, frame.f_lasti, frame.f_lineno)
    return result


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

# A line magic that starts a block. `statements` and `tail` are the Python it runs.
Magic = collections.namedtuple("Magic", "name statements tail hidden")

# What to run for a block. `tail` is the expression whose value is shown.
# When `help` is set, `tail` is the thing to describe. `magic` is a Magic or None.
Plan = collections.namedtuple("Plan", "statements tail hidden help magic")

# The only magics. A block may start with one of them, followed by a space.
MAGIC_PREFIXES = (("%timeit ", "timeit"), ("%time ", "time"))

# What `read_magic` found: the magic, its statement, the line it was on, and
# the block with that line emptied. The other lines keep their numbers.
MagicLine = collections.namedtuple("MagicLine", "name statement index rest")


def read_magic(code):
    """Finds a %time or %timeit line as the first line that is not blank. Returns None if absent.

    Only a leading percent sign counts, so a block is never read as anything
    but Python unless its first line starts with one of the two magics.
    """
    lines = split_lines(code)
    for index, line in enumerate(lines):
        if line.strip() == "":
            continue
        for prefix, name in MAGIC_PREFIXES:
            statement = line[len(prefix) :].strip()
            if line.startswith(prefix) and statement != "":
                ending = line[len(line.rstrip("\r\n")) :]
                rest = "".join(lines[:index]) + ending + "".join(lines[index + 1 :])
                return MagicLine(name, statement, index, rest)
        return None
    return None


def parse_magic(found, filename):
    try:
        tree = ast.parse(found.statement, filename)
    except SyntaxError as error:
        # Point at the line of the block, not the line of the statement.
        for field in ("lineno", "end_lineno"):
            if getattr(error, field, None) is not None:
                setattr(error, field, getattr(error, field) + found.index)
        raise
    ast.increment_lineno(tree, found.index)
    tail, hidden = split_tail(tree, found.statement)
    return Magic(found.name, tree, tail, hidden)


def split_tail(tree, code):
    """Takes the last expression off a tree. Returns it, and whether a semicolon hides its value."""
    if tree.body and isinstance(tree.body[-1], ast.Expr):
        return ast.Expression(tree.body.pop().value), has_trailing_semicolon(code)
    return None, False


def compile_steps(statements, tail, filename, flags):
    steps = []
    if statements.body:
        steps.append(compile(statements, filename, "exec", flags, True))
    if tail is not None:
        steps.append(compile(tail, filename, "eval", flags, True))
    return steps


# The loop of timeit, with the statements of the user in it. They keep their
# own line numbers, so errors point at the block, and assignments stay inside.
TIMEIT_TEMPLATE = (
    "def tinker_timeit(_loops, _timer):\n"
    "    _start = _timer()\n"
    "    for _loop in _loops:\n"
    "        pass\n"
    "    return _timer() - _start\n"
)


def timeit_function(magic):
    body = list(magic.statements.body)
    if magic.tail is not None:
        body.append(ast.Expr(magic.tail.body))
    module = ast.parse(TIMEIT_TEMPLATE)
    module.body[0].body[1].body = body or [ast.Pass()]
    return ast.fix_missing_locations(module)


def next_loop_count(loops):
    """Steps through 1, 2, 5, 10, 20, 50 ... so a pass never overshoots by more than 2.5 times."""
    digits = loops
    while digits >= 10:
        digits //= 10
    scale = loops // digits
    return {1: 2, 2: 5, 5: 10}[digits] * scale


def format_duration(seconds):
    """Writes a duration with three digits and the unit that fits, like IPython."""
    for unit, size in (("s", 1.0), ("ms", 1e-3), ("\u00b5s", 1e-6), ("ns", 1e-9)):
        if seconds >= size or unit == "ns":
            break
    text = "%.3g" % (seconds / size)
    if "e" in text:
        text = "%d" % round(seconds / size)
    return "%s %s" % (text, unit)


def plan_block(code, filename):
    """Splits a block into statements and a last expression, as a REPL does."""
    found = read_magic(code)
    magic = parse_magic(found, filename) if found else None
    if found:
        code = found.rest
    try:
        tree = ast.parse(code, filename)
    except SyntaxError:
        planned = plan_help(code, filename)
        if planned is None:
            raise
        return planned._replace(magic=magic)
    tail, hidden = split_tail(tree, code)
    return Plan(tree, tail, hidden, None, magic)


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
    return Plan(head, target, False, HelpRequest(subject, marks == 2), None)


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
    message = {"type": "error", "kind": type(error).__name__, "text": clip_error(text)}
    if isinstance(line, int):
        message["line"] = line
    return message


THREAD_GRACE_SECONDS = 1.0


def split_lines(code):
    """Split like Python numbers lines: only on \\n, \\r\\n and \\r, keeping the endings."""
    return re.findall(r"[^\r\n]*(?:\r\n|\r|\n)|[^\r\n]+", code)


def prepare_matplotlib():
    """Makes matplotlib draw without a window, whenever the code imports it.

    The environment is read when matplotlib loads, so nothing is imported here:
    that would cost every session its start time. Child processes inherit it.
    """
    os.environ["MPLBACKEND"] = "Agg"
    # plt.show() has no window to open. The figures are shown when the block ends.
    warnings.filterwarnings("ignore", message="FigureCanvasAgg is non-interactive", category=UserWarning)


def main():
    # First of all, so an early interrupt does not end the process.
    gate = InterruptGate()
    gate.install()
    prepare_matplotlib()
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
    protocol = Protocol(source, sink, notes, gate)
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
    except (BrokenPipeError, KeyboardInterrupt):
        # Tinker went away, or a late signal came. There is nobody left to tell.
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
