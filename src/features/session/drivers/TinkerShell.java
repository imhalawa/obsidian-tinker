/*
 * Tinker Java session driver.
 *
 * Tinker starts this file once per note with `java TinkerShell.java`. It reads
 * one JSON message per line on stdin and writes one JSON message per line on
 * stdout (see the session feature for the message format).
 *
 * Needs a JDK 11 or newer, not only a JRE. Uses only the JDK. The code uses
 * Java 11 syntax, so it also runs on newer versions.
 */

import java.io.BufferedOutputStream;
import java.io.BufferedReader;
import java.io.FileDescriptor;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.io.PrintStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.Deque;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.locks.Condition;
import java.util.concurrent.locks.ReentrantLock;
import java.util.stream.Collectors;

import jdk.jshell.DeclarationSnippet;
import jdk.jshell.Diag;
import jdk.jshell.EvalException;
import jdk.jshell.JShell;
import jdk.jshell.MethodSnippet;
import jdk.jshell.Snippet;
import jdk.jshell.SnippetEvent;
import jdk.jshell.SourceCodeAnalysis;
import jdk.jshell.TypeDeclSnippet;
import jdk.jshell.UnresolvedReferenceException;
import jdk.jshell.VarSnippet;

public final class TinkerShell {

    /** Longest text sent in one `out` message, in characters. */
    static final int OUTPUT_LIMIT = 65536;
    /** Printed text waits this long (milliseconds) for more text before it goes out. */
    static final long OUTPUT_DELAY = 50;
    /** A read of System.in that has no line yet asks again after this long (milliseconds). */
    static final int INPUT_POLL = 20;
    /** After this long (milliseconds) an interrupt that did not stop the block ends the Java process. */
    static final long KILL_AFTER = 5000;
    static final String LOST = "Variables were lost; the session was restarted.";
    /** While a block is being interrupted, jshell is told to stop this often (milliseconds). */
    static final long STOP_REPEAT = 100;
    /** At most this many errors of one snippet are written out. */
    static final int MAX_ERRORS = 3;
    /** At most this many `Caused by` parts and stack frames are written out. */
    static final int MAX_CAUSES = 4;
    static final int MAX_FRAMES = 30;
    /** The imports every block can use, the same as in the jshell tool. */
    static final String[] DEFAULT_IMPORTS = {
        "java.io.*", "java.math.*", "java.net.*", "java.nio.file.*", "java.util.*", "java.util.concurrent.*",
        "java.util.function.*", "java.util.prefs.*", "java.util.regex.*", "java.util.stream.*",
    };
    /**
     * Run once in the remote process. It puts a System.in there that reads from the stream of
     * jshell, turns the byte END into the end of input, and asks again after a short sleep when it
     * gets WAIT. The sleep can be stopped, so an interrupt reaches a block that waits for input.
     */
    static final String INSTALL_INPUT = "{ final java.io.InputStream tinkerIn = System.in;"
            + " System.setIn(new java.io.InputStream() {"
            + " public int read() throws java.io.IOException {"
            + " for (;;) {"
            + " int b = tinkerIn.read();"
            + " if (b == " + ProtocolInput.END + ") return -1;"
            + " if (b != " + ProtocolInput.WAIT + ") return b;"
            + " try { Thread.sleep(" + INPUT_POLL + "); }"
            + " catch (InterruptedException e) { throw new java.io.InterruptedIOException(); } } }"
            + " public int read(byte[] buffer, int offset, int length) throws java.io.IOException {"
            + " if (length == 0) return 0;"
            + " int b = read();"
            + " if (b < 0) return -1;"
            + " buffer[offset] = (byte) b;"
            + " return 1; } }); }";
    /**
     * Run once in the remote process. When the driver ends, however it ends (a kill leaves no time for
     * a clean up), the remote process halts at once. Without this a thread, a lock or a shutdown hook
     * of the user's code can keep it running for good. The pid is the driver's, so the remote process
     * needs no other way to know its parent.
     */
    static String watchDriver(long driverPid) {
        return "{ java.util.Optional<ProcessHandle> driver = ProcessHandle.of(" + driverPid + "L);"
                + " if (driver.isPresent()) { driver.get().onExit().thenRun(() -> Runtime.getRuntime().halt(0)); }"
                + " else { Runtime.getRuntime().halt(0); } }";
    }

    /** Run in the remote process before a block: remembers the newest thread there. */
    static final String MARK_THREADS = "{ long newest = 0;"
            + " for (Thread thread : Thread.getAllStackTraces().keySet()) { newest = Math.max(newest, thread.getId()); }"
            + " System.setProperty(\"tinker.newest\", Long.toString(newest)); }";
    /**
     * Run in the remote process after an interrupt: how many threads, started after the mark, still
     * run. Helpers of the JDK that start by themselves do not count.
     */
    static final String COUNT_NEW_THREADS = "Thread.getAllStackTraces().keySet().stream()"
            + ".filter(thread -> thread.isAlive() && thread != Thread.currentThread()"
            + " && thread.getId() > Long.parseLong(System.getProperty(\"tinker.newest\"))"
            + " && !thread.getName().startsWith(\"ForkJoinPool\")"
            + " && !thread.getName().startsWith(\"process reaper\")"
            + " && !thread.getName().startsWith(\"Cleaner-\")"
            + " && !thread.getName().startsWith(\"Common-Cleaner\"))"
            + ".count()";
    /** How long (milliseconds) the check for threads may take before the remote process counts as stuck. */
    static final long THREAD_CHECK_LIMIT = 3000;
    static final String THREADS_LEFT = "\nSome threads started by this block are still running"
            + " (for example a deadlock). Restart the session to clear them.";
    /** The remote Java process that runs the code writes and reads text as UTF-8. */
    static final String[] REMOTE_OPTIONS = {
        "-Dfile.encoding=UTF-8", "-Dstdout.encoding=UTF-8", "-Dstderr.encoding=UTF-8",
    };

    public static void main(String[] args) throws Exception {
        // The protocol keeps the real stdout. Nothing else may print on it.
        OutputStream protocolOut = new BufferedOutputStream(new FileOutputStream(FileDescriptor.out), 1 << 16);
        System.setOut(System.err);
        Output output = new Output(protocolOut);
        new Driver(output).serve();
    }

    // ------------------------------------------------------------------ JSON

    /** A small JSON writer and reader for the flat messages of the protocol. */
    static final class Json {
        private static final int MAX_DEPTH = 64;
        private static final char[] HEX = "0123456789abcdef".toCharArray();

        private Json() {
        }

        /** Writes a string literal. Lone surrogates and the line separators are escaped, so the line stays valid UTF-8. */
        static void quote(StringBuilder out, CharSequence text) {
            out.append('"');
            int length = text.length();
            for (int i = 0; i < length; i++) {
                char c = text.charAt(i);
                switch (c) {
                    case '"':
                        out.append("\\\"");
                        break;
                    case '\\':
                        out.append("\\\\");
                        break;
                    case '\n':
                        out.append("\\n");
                        break;
                    case '\r':
                        out.append("\\r");
                        break;
                    case '\t':
                        out.append("\\t");
                        break;
                    case '\b':
                        out.append("\\b");
                        break;
                    case '\f':
                        out.append("\\f");
                        break;
                    default:
                        if (Character.isHighSurrogate(c) && i + 1 < length && Character.isLowSurrogate(text.charAt(i + 1))) {
                            out.append(c).append(text.charAt(i + 1));
                            i++;
                        } else if (c < 0x20 || c == '\u2028' || c == '\u2029' || Character.isSurrogate(c)) {
                            unicode(out, c);
                        } else {
                            out.append(c);
                        }
                }
            }
            out.append('"');
        }

        private static void unicode(StringBuilder out, char c) {
            out.append("\\u").append(HEX[(c >> 12) & 15]).append(HEX[(c >> 8) & 15]).append(HEX[(c >> 4) & 15]).append(HEX[c & 15]);
        }

        /** Writes one object. The arguments alternate key and value. A value is a String, a number, a boolean or a map of strings. */
        static String object(Object... pairs) {
            StringBuilder out = new StringBuilder();
            writeObject(out, pairs);
            return out.toString();
        }

        private static void writeObject(StringBuilder out, Object[] pairs) {
            out.append('{');
            for (int i = 0; i < pairs.length; i += 2) {
                if (i > 0) {
                    out.append(',');
                }
                quote(out, (String) pairs[i]);
                out.append(':');
                writeValue(out, pairs[i + 1]);
            }
            out.append('}');
        }

        private static void writeValue(StringBuilder out, Object value) {
            if (value instanceof String) {
                quote(out, (String) value);
            } else if (value instanceof Map) {
                Map<?, ?> map = (Map<?, ?>) value;
                Object[] pairs = new Object[map.size() * 2];
                int i = 0;
                for (Map.Entry<?, ?> entry : map.entrySet()) {
                    pairs[i++] = entry.getKey();
                    pairs[i++] = entry.getValue();
                }
                writeObject(out, pairs);
            } else {
                out.append(value);
            }
        }

        /** Reads one JSON object. Throws IllegalArgumentException when the text is not exactly one object. */
        static Map<String, Object> parseObject(String text) {
            Reader reader = new Reader(text);
            reader.skipSpace();
            Object value = reader.value(0);
            reader.skipSpace();
            if (reader.position != text.length() || !(value instanceof Map)) {
                throw new IllegalArgumentException("not one object");
            }
            @SuppressWarnings("unchecked")
            Map<String, Object> object = (Map<String, Object>) value;
            return object;
        }

        private static final class Reader {
            final String text;
            int position;

            Reader(String text) {
                this.text = text;
            }

            IllegalArgumentException fail() {
                return new IllegalArgumentException("bad JSON at " + position);
            }

            void skipSpace() {
                while (position < text.length()) {
                    char c = text.charAt(position);
                    if (c != ' ' && c != '\t' && c != '\n' && c != '\r') {
                        return;
                    }
                    position++;
                }
            }

            char peek() {
                if (position >= text.length()) {
                    throw fail();
                }
                return text.charAt(position);
            }

            void expect(char c) {
                if (peek() != c) {
                    throw fail();
                }
                position++;
            }

            Object value(int depth) {
                if (depth > MAX_DEPTH) {
                    throw fail();
                }
                char c = peek();
                if (c == '{') {
                    return object(depth);
                } else if (c == '[') {
                    return array(depth);
                } else if (c == '"') {
                    return string();
                } else if (text.startsWith("true", position)) {
                    position += 4;
                    return Boolean.TRUE;
                } else if (text.startsWith("false", position)) {
                    position += 5;
                    return Boolean.FALSE;
                } else if (text.startsWith("null", position)) {
                    position += 4;
                    return null;
                }
                return number();
            }

            Map<String, Object> object(int depth) {
                Map<String, Object> map = new LinkedHashMap<>();
                expect('{');
                skipSpace();
                if (peek() == '}') {
                    position++;
                    return map;
                }
                for (;;) {
                    skipSpace();
                    String key = string();
                    skipSpace();
                    expect(':');
                    skipSpace();
                    map.put(key, value(depth + 1));
                    skipSpace();
                    char c = peek();
                    position++;
                    if (c == '}') {
                        return map;
                    } else if (c != ',') {
                        throw fail();
                    }
                }
            }

            List<Object> array(int depth) {
                List<Object> list = new ArrayList<>();
                expect('[');
                skipSpace();
                if (peek() == ']') {
                    position++;
                    return list;
                }
                for (;;) {
                    skipSpace();
                    list.add(value(depth + 1));
                    skipSpace();
                    char c = peek();
                    position++;
                    if (c == ']') {
                        return list;
                    } else if (c != ',') {
                        throw fail();
                    }
                }
            }

            String string() {
                expect('"');
                StringBuilder out = new StringBuilder();
                for (;;) {
                    char c = peek();
                    position++;
                    if (c == '"') {
                        return out.toString();
                    } else if (c == '\\') {
                        out.append(escape());
                    } else if (c < 0x20) {
                        throw fail();
                    } else {
                        out.append(c);
                    }
                }
            }

            char escape() {
                char c = peek();
                position++;
                switch (c) {
                    case '"':
                    case '\\':
                    case '/':
                        return c;
                    case 'b':
                        return '\b';
                    case 'f':
                        return '\f';
                    case 'n':
                        return '\n';
                    case 'r':
                        return '\r';
                    case 't':
                        return '\t';
                    case 'u':
                        if (position + 4 > text.length()) {
                            throw fail();
                        }
                        int code = 0;
                        for (int i = 0; i < 4; i++) {
                            int digit = Character.digit(text.charAt(position + i), 16);
                            if (digit < 0) {
                                throw fail();
                            }
                            code = code * 16 + digit;
                        }
                        position += 4;
                        return (char) code;
                    default:
                        throw fail();
                }
            }

            Double number() {
                int start = position;
                if (peek() == '-') {
                    position++;
                }
                int digits = skipDigits();
                if (digits == 0) {
                    throw fail();
                }
                if (position < text.length() && text.charAt(position) == '.') {
                    position++;
                    if (skipDigits() == 0) {
                        throw fail();
                    }
                }
                if (position < text.length() && (text.charAt(position) == 'e' || text.charAt(position) == 'E')) {
                    position++;
                    if (position < text.length() && (text.charAt(position) == '+' || text.charAt(position) == '-')) {
                        position++;
                    }
                    if (skipDigits() == 0) {
                        throw fail();
                    }
                }
                return Double.valueOf(text.substring(start, position));
            }

            int skipDigits() {
                int start = position;
                while (position < text.length() && text.charAt(position) >= '0' && text.charAt(position) <= '9') {
                    position++;
                }
                return position - start;
            }
        }
    }

    // ---------------------------------------------------------------- output

    /**
     * The one place that writes to the protocol. Printed text is grouped: it goes
     * out after OUTPUT_DELAY, or when it reaches OUTPUT_LIMIT, and always before any
     * other message, so the order of text and messages is the order they happened.
     *
     * Only the output thread and `send` write to the pipe, and they hold no lock that printing needs
     * while they do. A reader that is slow can hold up the pipe, but never a thread that prints: it
     * waits only when too much text is queued, and after an interrupt it drops the text instead.
     */
    static final class Output {
        /** More queued text than this makes a printing thread wait for the pipe to take some. */
        private static final int QUEUE_LIMIT = OUTPUT_LIMIT * 4;

        private final OutputStream sink;
        /** Held while text goes to the pipe, so that text and messages leave in order. */
        private final ReentrantLock sinkLock = new ReentrantLock();
        /** Guards the queue. Never held while the pipe is written. */
        private final ReentrantLock lock = new ReentrantLock();
        private final Condition changed = lock.newCondition();
        private final List<String[]> queued = new ArrayList<>();
        private final StringBuilder current = new StringBuilder();
        private String currentStream = "stdout";
        private int queuedLength;
        private long pendingSince;
        private volatile boolean afterInterrupt;

        Output(OutputStream sink) {
            this.sink = sink;
            Thread flusher = new Thread(this::flushLoop, "tinker-output");
            flusher.setDaemon(true);
            flusher.start();
        }

        /** Adds printed text to the stream `stdout` or `stderr`. */
        void write(String stream, CharSequence text) {
            if (text.length() == 0) {
                return;
            }
            lock.lock();
            try {
                while (queuedLength >= QUEUE_LIMIT) {
                    if (afterInterrupt) {
                        return;
                    }
                    changed.await(20, TimeUnit.MILLISECONDS);
                }
                if (current.length() > 0 && !currentStream.equals(stream)) {
                    queued.add(new String[] {currentStream, current.toString()});
                    current.setLength(0);
                }
                if (queuedLength == 0) {
                    pendingSince = System.nanoTime();
                }
                currentStream = stream;
                current.append(text);
                queuedLength += text.length();
                changed.signalAll();
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            } finally {
                lock.unlock();
            }
        }

        /**
         * Between an interrupt and the next run, text that cannot get past a reader that is not taking
         * the output is dropped. Otherwise a loop that prints all the time could not be stopped, because
         * it waits for the pipe, and the session would have to end the process and lose the variables.
         */
        void afterInterrupt(boolean on) {
            afterInterrupt = on;
        }

        /** Sends one message line, after all text printed so far. */
        void send(String json) {
            sinkLock.lock();
            try {
                writeQueued();
                writeLine(json);
            } finally {
                sinkLock.unlock();
            }
        }

        void flush() {
            sinkLock.lock();
            try {
                writeQueued();
            } finally {
                sinkLock.unlock();
            }
        }

        private void flushLoop() {
            for (;;) {
                lock.lock();
                try {
                    if (queuedLength == 0) {
                        changed.await();
                        continue;
                    }
                    long waitMillis = OUTPUT_DELAY - (System.nanoTime() - pendingSince) / 1_000_000;
                    if (waitMillis > 0 && queuedLength < OUTPUT_LIMIT) {
                        changed.await(waitMillis, TimeUnit.MILLISECONDS);
                        continue;
                    }
                } catch (InterruptedException e) {
                    return;
                } finally {
                    lock.unlock();
                }
                flush();
            }
        }

        /** Must hold `sinkLock`. Writes the queued text in messages of at most OUTPUT_LIMIT characters. */
        private void writeQueued() {
            List<String[]> taken;
            lock.lock();
            try {
                if (current.length() > 0) {
                    queued.add(new String[] {currentStream, current.toString()});
                    current.setLength(0);
                }
                taken = new ArrayList<>(queued);
                queued.clear();
                queuedLength = 0;
                changed.signalAll();
            } finally {
                lock.unlock();
            }
            for (String[] chunk : taken) {
                String text = chunk[1];
                int start = 0;
                int length = text.length();
                while (start < length) {
                    int end = Math.min(length, start + OUTPUT_LIMIT);
                    if (end < length && Character.isHighSurrogate(text.charAt(end - 1))) {
                        end--;
                    }
                    StringBuilder line = new StringBuilder(end - start + 48);
                    line.append("{\"type\":\"out\",\"stream\":\"").append(chunk[0]).append("\",\"text\":");
                    Json.quote(line, text.subSequence(start, end));
                    line.append('}');
                    writeLine(line.toString());
                    start = end;
                }
            }
        }

        private void writeLine(String json) {
            try {
                sink.write(json.getBytes(StandardCharsets.UTF_8));
                sink.write('\n');
                sink.flush();
            } catch (IOException e) {
                // Tinker closed the pipe: nobody is listening any more.
                Runtime.getRuntime().halt(0);
            }
        }
    }

    // ---------------------------------------------------------------- values

    /** Turns the text jshell makes for a value into text for a learner. */
    static final class Values {
        private Values() {
        }

        static String format(String jshellText) {
            try {
                String list = new ArrayText(jshellText).read();
                return list == null ? jshellText : list;
            } catch (RuntimeException e) {
                // Not the shape we know: keep the text of jshell.
                return jshellText;
            }
        }

        /**
         * Reads the way jshell prints an array, such as `int[2][] { int[2] { 1, 2 }, int[1] { 3 } }`,
         * and writes it as Arrays.deepToString would: `[[1, 2], [3]]`.
         */
        private static final class ArrayText {
            private final String text;
            private int position;

            ArrayText(String text) {
                this.text = text;
            }

            /** Returns null when the text is not an array. Throws when it looks like one but is not whole. */
            String read() {
                if (arrayStart(0) < 0) {
                    return null;
                }
                StringBuilder out = new StringBuilder();
                array(out);
                if (position != text.length()) {
                    throw new IllegalStateException("text after the array");
                }
                return out.toString();
            }

            /** The index after `Type[2][] { `, or -1 when no array starts at `from`. */
            private int arrayStart(int from) {
                int i = from;
                int nameStart = i;
                while (i < text.length() && (Character.isLetterOrDigit(text.charAt(i)) || text.charAt(i) == '_'
                        || text.charAt(i) == '$' || text.charAt(i) == '.')) {
                    i++;
                }
                if (i == nameStart || i >= text.length() || text.charAt(i) != '[') {
                    return -1;
                }
                i++;
                int digitsStart = i;
                while (i < text.length() && Character.isDigit(text.charAt(i))) {
                    i++;
                }
                if (i == digitsStart || i >= text.length() || text.charAt(i) != ']') {
                    return -1;
                }
                i++;
                while (text.startsWith("[]", i)) {
                    i += 2;
                }
                return text.startsWith(" { ", i) ? i + 3 : -1;
            }

            private void array(StringBuilder out) {
                position = arrayStart(position);
                out.append('[');
                // An empty array is written with two spaces: "{  }".
                if (text.startsWith(" }", position)) {
                    position += 2;
                    out.append(']');
                    return;
                }
                for (;;) {
                    element(out);
                    if (text.startsWith(", ", position)) {
                        position += 2;
                        out.append(", ");
                    } else if (text.startsWith(" }", position)) {
                        position += 2;
                        out.append(']');
                        return;
                    } else {
                        throw new IllegalStateException("bad array");
                    }
                }
            }

            private void element(StringBuilder out) {
                if (position >= text.length()) {
                    throw new IllegalStateException("bad array");
                }
                char c = text.charAt(position);
                if (arrayStart(position) >= 0) {
                    array(out);
                } else if (c == '"' || c == '\'') {
                    quoted(out, c);
                } else {
                    plain(out);
                }
            }

            /** A string or a char: jshell writes it with quotes and escapes, Arrays.toString without. */
            private void quoted(StringBuilder out, char quote) {
                position++;
                for (;;) {
                    if (position >= text.length()) {
                        throw new IllegalStateException("bad string");
                    }
                    char c = text.charAt(position++);
                    if (c == quote) {
                        return;
                    } else if (c != '\\') {
                        out.append(c);
                        continue;
                    }
                    char e = text.charAt(position++);
                    switch (e) {
                        case 'n':
                            out.append('\n');
                            break;
                        case 't':
                            out.append('\t');
                            break;
                        case 'r':
                            out.append('\r');
                            break;
                        case 'b':
                            out.append('\b');
                            break;
                        case 'f':
                            out.append('\f');
                            break;
                        case 'u':
                            out.append((char) Integer.parseInt(text.substring(position, position + 4), 16));
                            position += 4;
                            break;
                        default:
                            out.append(e);
                    }
                }
            }

            /** Anything else is the toString of an object. It ends at ", " or " }" outside brackets. */
            private void plain(StringBuilder out) {
                int depth = 0;
                int start = position;
                while (position < text.length()) {
                    char c = text.charAt(position);
                    if (depth == 0 && (text.startsWith(", ", position) || text.startsWith(" }", position))) {
                        break;
                    }
                    if (c == '(' || c == '[' || c == '{') {
                        depth++;
                    } else if (c == ')' || c == ']' || c == '}') {
                        depth--;
                    }
                    position++;
                }
                if (position == start || depth != 0) {
                    throw new IllegalStateException("bad element");
                }
                out.append(text, start, position);
            }
        }
    }

    // ---------------------------------------------------------------- traces

    /** Hides the inside of jshell in text that user code printed, such as a stack trace. */
    static final class Traces {
        private static final String WRAPPER = "REPL.$JShell$";

        private Traces() {
        }

        /** Cleans whole lines only. Text that does not end with a newline stays as it is. */
        static String clean(String text) {
            if (!text.endsWith("\n") || (!text.contains("\tat ") && !text.contains(WRAPPER))) {
                return text;
            }
            StringBuilder out = new StringBuilder(text.length());
            String[] lines = text.split("\n", -1);
            // The last part, after the final newline, is empty: it is not a line.
            for (int i = 0; i < lines.length - 1; i++) {
                String line = lines[i];
                String cleaned = line.startsWith("\tat ") ? frame(line.substring(4)) : withoutWrapper(line);
                if (cleaned != null) {
                    out.append(cleaned).append('\n');
                }
            }
            return out.toString();
        }

        /** The text of a frame line, or null when the frame is part of jshell or of how it calls the code. */
        private static String frame(String frame) {
            if (frame.startsWith("jdk.jshell/") || frame.startsWith("java.base/jdk.internal.reflect.")
                    || frame.startsWith("java.base/java.lang.reflect.Method.invoke")) {
                return null;
            }
            if (!frame.startsWith(WRAPPER)) {
                return "\tat " + frame;
            }
            String name = withoutWrapper(frame);
            int open = name.indexOf('(');
            name = open < 0 ? name : name.substring(0, open);
            if (name.startsWith("do_it$")) {
                name = "";
            } else if (name.substring(name.lastIndexOf('.') + 1).startsWith("lambda$")) {
                name = name.substring(0, name.lastIndexOf('.') + 1) + "lambda";
            }
            return "\tat " + name + "(your code)";
        }

        /** `REPL.$JShell$12.size` and `REPL.$JShell$12$Dog.bark` become `size` and `Dog.bark`. */
        static String withoutWrapper(String text) {
            StringBuilder out = new StringBuilder(text.length());
            int from = 0;
            for (;;) {
                int found = text.indexOf(WRAPPER, from);
                if (found < 0) {
                    out.append(text, from, text.length());
                    return out.toString();
                }
                out.append(text, from, found);
                int end = found + WRAPPER.length();
                while (end < text.length() && Character.isLetterOrDigit(text.charAt(end))) {
                    end++;
                }
                if (end < text.length() && (text.charAt(end) == '.' || text.charAt(end) == '$')) {
                    end++;
                }
                from = end;
            }
        }
    }

    // ----------------------------------------------------------------- input

    /**
     * What the user code reads from System.in. Lines come from `input` messages. When the code
     * reads and no line is waiting, the driver sends `need-input` once.
     *
     * This stream must never block. Jshell reads it on the thread that also brings the output of
     * the code back, so a wait here would hold back everything the code prints meanwhile. And an
     * end of stream (-1) would close System.in for good. So the remote process gets a wrapper
     * (see INSTALL_INPUT) and this stream answers with single marker bytes that cannot occur in
     * UTF-8 text: END for the end of input, and WAIT for "nothing yet, ask again soon".
     */
    static final class ProtocolInput extends InputStream {
        static final int END = 0xFF;
        static final int WAIT = 0xFE;

        private final Output output;
        private final Deque<byte[]> waiting = new ArrayDeque<>();
        private boolean asked;

        ProtocolInput(Output output) {
            this.output = output;
        }

        synchronized void feedLine(String text) {
            waiting.addLast((text + "\n").getBytes(StandardCharsets.UTF_8));
        }

        synchronized void feedEnd() {
            waiting.addLast(new byte[] {(byte) END});
        }

        /** At the end of a block: the lines it did not read are dropped. */
        synchronized void discard() {
            waiting.clear();
            asked = false;
        }

        @Override
        public int read() {
            byte[] one = new byte[1];
            read(one, 0, 1);
            return one[0] & 0xff;
        }

        @Override
        public synchronized int read(byte[] buffer, int offset, int length) {
            if (length == 0) {
                return 0;
            }
            byte[] head = waiting.peekFirst();
            if (head == null) {
                if (!asked) {
                    asked = true;
                    output.send(Json.object("type", "need-input"));
                }
                buffer[offset] = (byte) WAIT;
                return 1;
            }
            asked = false;
            int count = Math.min(length, head.length);
            System.arraycopy(head, 0, buffer, offset, count);
            waiting.removeFirst();
            if (count < head.length) {
                waiting.addFirst(java.util.Arrays.copyOfRange(head, count, head.length));
            }
            return count;
        }
    }

    // --------------------------------------------------------------- session

    /** Bytes written by the remote process, sent on as text. A character cut in two stays until the rest comes. */
    static final class TextSink extends OutputStream {
        /** Windows println ends lines with CRLF. Learners see the same text on every system. */
        private static final boolean WINDOWS_LINES = "\r\n".equals(System.lineSeparator());
        private final Output output;
        private final String stream;
        private byte[] carry = new byte[0];

        TextSink(Output output, String stream) {
            this.output = output;
            this.stream = stream;
        }

        @Override
        public synchronized void write(int b) {
            write(new byte[] {(byte) b}, 0, 1);
        }

        @Override
        public synchronized void write(byte[] bytes, int offset, int length) {
            byte[] all = new byte[carry.length + length];
            System.arraycopy(carry, 0, all, 0, carry.length);
            System.arraycopy(bytes, offset, all, carry.length, length);
            int whole = all.length;
            // A UTF-8 character is at most four bytes: look for a start byte in the last three.
            for (int back = 1; back <= 3 && back <= all.length; back++) {
                int b = all[all.length - back] & 0xff;
                if ((b & 0xc0) == 0x80) {
                    continue;
                }
                int needed = b >= 0xf0 ? 4 : b >= 0xe0 ? 3 : b >= 0xc0 ? 2 : 1;
                if (needed > back) {
                    whole = all.length - back;
                }
                break;
            }
            carry = java.util.Arrays.copyOfRange(all, whole, all.length);
            if (whole > 0) {
                String text = new String(all, 0, whole, StandardCharsets.UTF_8);
                if (WINDOWS_LINES) {
                    text = text.replace("\r\n", "\n");
                }
                output.write(stream, Traces.clean(text));
            }
        }
    }

    /** One part of a block that jshell can run alone, with the line where it starts. */
    static final class Piece {
        final String source;
        final int startLine;

        Piece(String source, int startLine) {
            this.source = source;
            this.startLine = startLine;
        }
    }

    /** Where a snippet came from, to name its lines in messages. */
    static final class Origin {
        final int run;
        final int startLine;

        Origin(int run, int startLine) {
            this.run = run;
            this.startLine = startLine;
        }
    }

    /** Finds out which block is a whole program, and what to call to run it. */
    static final class Programs {
        private Programs() {
        }

        /** The line (from 1) of a `package` declaration that opens the code, or 0 when there is none. */
        static int packageLine(String code) {
            int i = 0;
            int line = 1;
            int n = code.length();
            while (i < n) {
                char c = code.charAt(i);
                if (c == '\n') {
                    line++;
                    i++;
                } else if (Character.isWhitespace(c)) {
                    i++;
                } else if (code.startsWith("//", i)) {
                    while (i < n && code.charAt(i) != '\n') {
                        i++;
                    }
                } else if (code.startsWith("/*", i)) {
                    int end = code.indexOf("*/", i + 2);
                    int stop = end < 0 ? n : end + 2;
                    for (int k = i; k < stop; k++) {
                        if (code.charAt(k) == '\n') {
                            line++;
                        }
                    }
                    i = stop;
                } else {
                    boolean word = code.startsWith("package", i);
                    int after = i + "package".length();
                    boolean whole = after >= n || !Character.isJavaIdentifierPart(code.charAt(after));
                    return word && whole ? line : 0;
                }
            }
            return 0;
        }

        /**
         * The call that runs the program of a block, or null when the block is not a program. A program
         * has only imports, types and methods, and either one loose `main` or a last type with a
         * `public static void main(String[])`.
         */
        static Piece mainCall(List<Snippet> defined, String code, List<Piece> pieces) {
            if (defined.isEmpty()) {
                return null;
            }
            for (Snippet snippet : defined) {
                Snippet.Kind kind = snippet.kind();
                if (kind != Snippet.Kind.IMPORT && kind != Snippet.Kind.TYPE_DECL
                        && kind != Snippet.Kind.METHOD) {
                    return null;
                }
            }
            TypeDeclSnippet lastType = null;
            String lastTypeSource = null;
            List<MethodSnippet> mains = new ArrayList<>();
            for (int i = 0; i < defined.size(); i++) {
                Snippet snippet = defined.get(i);
                if (snippet instanceof TypeDeclSnippet) {
                    lastType = (TypeDeclSnippet) snippet;
                    lastTypeSource = snippet.source();
                } else if (snippet instanceof MethodSnippet && ((MethodSnippet) snippet).name().equals("main")) {
                    mains.add((MethodSnippet) snippet);
                }
            }
            int mainLine = mainLine(lastTypeSource, pieces, lastType);
            boolean classic = lastType != null && mainLine > 0;
            if (classic && mains.isEmpty()) {
                return new Piece(lastType.name() + ".main(new String[0]);", mainLine);
            }
            if (!classic && mains.size() == 1) {
                MethodSnippet main = mains.get(0);
                String signature = main.signature().replace("java.lang.", "").replace(" ", "");
                int line = lineOf(pieces, main);
                if (signature.equals("()void")) {
                    return new Piece("main();", line);
                }
                if (signature.equals("(String[])void") || signature.equals("(String...)void")) {
                    return new Piece("main(new String[0]);", line);
                }
            }
            return null;
        }

        /** The line of the block where main of the type starts, or 0 when the type has no classic main. */
        private static int mainLine(String source, List<Piece> pieces, TypeDeclSnippet type) {
            if (source == null) {
                return 0;
            }
            int offset = classicMain(source);
            if (offset < 0) {
                return 0;
            }
            int line = lineOf(pieces, type);
            for (int i = 0; i < offset; i++) {
                if (source.charAt(i) == '\n') {
                    line++;
                }
            }
            return line;
        }

        /** The line of the block where the snippet starts, or 1 when it cannot be found. */
        private static int lineOf(List<Piece> pieces, Snippet snippet) {
            String wanted = snippet.source().strip();
            for (Piece piece : pieces) {
                if (piece.source.strip().equals(wanted)) {
                    return piece.startLine;
                }
            }
            return 1;
        }

        /**
         * Where `static void main(String[] ...)` starts in the source of a type, as an offset, or -1.
         * Only members of the type itself count, not those of nested types, comments or strings.
         */
        static int classicMain(String source) {
            String masked = mask(source);
            int depth = 0;
            int memberStart = 0;
            for (int i = 0; i < masked.length(); i++) {
                char c = masked.charAt(i);
                if (c == '{') {
                    depth++;
                    if (depth == 1) {
                        memberStart = i + 1;
                    }
                } else if (c == '}') {
                    depth--;
                } else if (c == ';' && depth == 1) {
                    memberStart = i + 1;
                } else if (c == '(' && depth == 1) {
                    int close = masked.indexOf(')', i);
                    if (close < 0) {
                        return -1;
                    }
                    String head = masked.substring(memberStart, i);
                    if (head.matches("(?s).*\\bstatic\\b.*\\bvoid\\s+main\\s*")
                            && stringArray(masked.substring(i + 1, close))) {
                        return memberStart + firstNonSpace(head);
                    }
                    i = close;
                }
            }
            return -1;
        }

        private static int firstNonSpace(String text) {
            int i = 0;
            while (i < text.length() && Character.isWhitespace(text.charAt(i))) {
                i++;
            }
            return i;
        }

        private static boolean stringArray(String parameters) {
            String text = parameters.replaceAll("@\\w+(\\([^)]*\\))?", " ").replaceAll("\\bfinal\\b", " ")
                    .replaceAll("\\s*(\\[|\\]|\\.\\.\\.)\\s*", "$1").strip();
            return text.matches("(java\\.lang\\.)?String(\\[\\]|\\.\\.\\.)\\s*[\\w$]+")
                    || text.matches("(java\\.lang\\.)?String\\s+[\\w$]+\\[\\]");
        }

        /** The source with comments, strings and characters blanked out (same length, same lines). */
        static String mask(String source) {
            StringBuilder out = new StringBuilder(source.length());
            int i = 0;
            int n = source.length();
            while (i < n) {
                char c = source.charAt(i);
                if (source.startsWith("//", i)) {
                    while (i < n && source.charAt(i) != '\n') {
                        out.append(' ');
                        i++;
                    }
                } else if (source.startsWith("/*", i)) {
                    int end = source.indexOf("*/", i + 2);
                    int stop = end < 0 ? n : end + 2;
                    blank(out, source, i, stop);
                    i = stop;
                } else if (source.startsWith("\"\"\"", i)) {
                    int end = textBlockEnd(source, i + 3);
                    blank(out, source, i, end);
                    i = end;
                } else if (c == '"' || c == '\'') {
                    int stop = i + 1;
                    while (stop < n && source.charAt(stop) != c && source.charAt(stop) != '\n') {
                        stop += source.charAt(stop) == '\\' ? 2 : 1;
                    }
                    stop = Math.min(n, stop + 1);
                    blank(out, source, i, stop);
                    i = stop;
                } else {
                    out.append(c);
                    i++;
                }
            }
            return out.toString();
        }

        private static int textBlockEnd(String source, int from) {
            int i = from;
            while (i < source.length()) {
                if (source.charAt(i) == '\\') {
                    i += 2;
                } else if (source.startsWith("\"\"\"", i)) {
                    return i + 3;
                } else {
                    i++;
                }
            }
            return source.length();
        }

        private static void blank(StringBuilder out, String source, int from, int to) {
            for (int k = from; k < to; k++) {
                out.append(source.charAt(k) == '\n' ? '\n' : ' ');
            }
        }
    }

    /**
     * Finds the modifiers in front of a declaration. Jshell treats a declaration outside a class
     * differently from one inside: it refuses `synchronized` on a method and does not enforce `final`
     * or `volatile` on a variable. The session says so, because a learner would draw wrong conclusions.
     */
    static final class Modifiers {
        private static final List<String> KNOWN = List.of("public", "protected", "private", "static", "final",
                "synchronized", "volatile", "transient", "abstract", "native", "strictfp", "default", "sealed");

        static final String SYNCHRONIZED_ADVICE = "Note: \"synchronized\" is not allowed on a method outside a class "
                + "in this session. Put the code inside a class (class Counter { synchronized void inc() { ... } }) "
                + "and it works like normal Java.";

        private Modifiers() {
        }

        /**
         * The modifiers at the start of a declaration, in source order. Comments, strings and annotations
         * in front of them are skipped. The scan stops at the first word that is not a modifier (a type,
         * a `class`, a name), so a name like `finalCount` or a word inside the body is never read.
         */
        static List<String> leading(String source) {
            String masked = Programs.mask(source);
            List<String> found = new ArrayList<>();
            int n = masked.length();
            int i = 0;
            while (true) {
                i = skipSpaces(masked, i);
                if (i >= n) {
                    return found;
                }
                if (masked.charAt(i) == '@') {
                    int nameStart = skipSpaces(masked, i + 1);
                    int nameEnd = nameStart;
                    while (nameEnd < n && (Character.isJavaIdentifierPart(masked.charAt(nameEnd))
                            || masked.charAt(nameEnd) == '.')) {
                        nameEnd++;
                    }
                    if (masked.substring(nameStart, nameEnd).equals("interface") || nameEnd == nameStart) {
                        return found;
                    }
                    i = skipSpaces(masked, nameEnd);
                    if (i < n && masked.charAt(i) == '(') {
                        i = afterParentheses(masked, i);
                    }
                    continue;
                }
                int end = i;
                while (end < n && Character.isJavaIdentifierPart(masked.charAt(end))) {
                    end++;
                }
                String word = masked.substring(i, end);
                if (!KNOWN.contains(word)) {
                    return found;
                }
                int next = skipSpaces(masked, end);
                if (word.equals("synchronized") && next < n && masked.charAt(next) == '(') {
                    // `synchronized (lock) { ... }` is a statement, not a modifier.
                    return found;
                }
                found.add(word);
                i = end;
            }
        }

        private static int skipSpaces(String text, int from) {
            int i = from;
            while (i < text.length() && Character.isWhitespace(text.charAt(i))) {
                i++;
            }
            return i;
        }

        /** The index after the `)` that closes the `(` at `open`, or the end of the text. */
        private static int afterParentheses(String text, int open) {
            int depth = 0;
            for (int i = open; i < text.length(); i++) {
                char c = text.charAt(i);
                if (c == '(') {
                    depth++;
                } else if (c == ')' && --depth == 0) {
                    return i + 1;
                }
            }
            return text.length();
        }
    }

    /** One jshell with its remote process. Every block runs in it, so definitions stay. */
    static final class Session {
        private final Output output;
        final ProtocolInput input;
        private volatile JShell shell;
        private final Map<String, Origin> origins = new HashMap<>();
        /** Guards the fields below, which the thread that reads messages and the thread that runs blocks share. */
        private final Object state = new Object();
        private boolean running;
        /** The snippets the running block defined, in order. Used by the thread that runs blocks only. */
        private final List<Snippet> defined = new ArrayList<>();
        /** Snippets that used something not defined yet. A later snippet of the block may define it. */
        private final List<Snippet> waiting = new ArrayList<>();
        private boolean interrupted;
        /** True once the snippet that an interrupt was meant for has returned, so nothing is left to stop. */
        private boolean stopLanded;
        /** True while no snippet is evaluating: the last one has returned and the next has not begun. */
        private boolean evalReturned;
        private boolean killed;
        /** True when the remote process knows its newest thread from before the running block. */
        private boolean threadsMarked;
        private int generation;
        /** Set when the Java process of the current jshell ended. A new jshell gets a new flag. */
        private volatile AtomicBoolean ended = new AtomicBoolean();
        /** True after the session was restarted and the driver did not yet count from 1 again. */
        private boolean restarted;

        Session(Output output) {
            this.output = output;
            this.input = new ProtocolInput(output);
            start();
        }

        private void start() {
            AtomicBoolean flag = new AtomicBoolean();
            ended = flag;
            shell = JShell.builder()
                    .out(new PrintStream(new TextSink(output, "stdout"), false))
                    .err(new PrintStream(new TextSink(output, "stderr"), false))
                    .in(input)
                    .remoteVMOptions(REMOTE_OPTIONS)
                    .build();
            for (String name : DEFAULT_IMPORTS) {
                shell.eval("import " + name + ";");
            }
            shell.eval(INSTALL_INPUT);
            shell.eval(watchDriver(ProcessHandle.current().pid()));
            shell.onShutdown(closed -> flag.set(true));
        }

        /** Ends the Java process of the session. Does not wait longer than a second. */
        void close() {
            JShell current = shell;
            Thread closer = new Thread(current::close, "tinker-close");
            closer.setDaemon(true);
            closer.start();
            try {
                closer.join(1000);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
        }

        /** Starts a fresh jshell. Everything defined before is gone. */
        private void restart() {
            JShell old = shell;
            origins.clear();
            input.discard();
            synchronized (state) {
                killed = false;
                restarted = true;
            }
            try {
                old.close();
            } catch (RuntimeException e) {
                // It is closed already.
            }
            start();
        }

        /**
         * Before a block: when the Java process ended since the last block (a thread called
         * System.exit, or something killed it), start a new one and say so. Returns true then.
         */
        boolean restartIfEnded() {
            if (!ended.get()) {
                return false;
            }
            restart();
            output.write("stderr", "warning: the Java process of the session ended after the last block. "
                    + LOST + "\n");
            return takeRestarted();
        }

        /** True once after a restart: the driver counts the runs from 1 again. */
        boolean takeRestarted() {
            synchronized (state) {
                boolean was = restarted;
                restarted = false;
                return was;
            }
        }

        /** Runs the snippets of a block in order. Returns false when the block stopped early. */
        boolean run(int number, String code) {
            synchronized (state) {
                running = true;
                interrupted = false;
                stopLanded = false;
                evalReturned = false;
                generation++;
                output.afterInterrupt(false);
            }
            markThreads();
            try {
                int packageLine = Programs.packageLine(code);
                if (packageLine > 0) {
                    refusePackage(code, packageLine);
                    return false;
                }
                List<Piece> pieces = split(code);
                defined.clear();
                waiting.clear();
                for (int i = 0; i < pieces.size(); i++) {
                    if (!evaluate(number, pieces.get(i), i == pieces.size() - 1)) {
                        return false;
                    }
                }
                warnAboutWaiting();
                Piece call = Programs.mainCall(defined, code, pieces);
                return call == null || evaluate(number, call, false);
            } finally {
                if (!waiting.isEmpty()) {
                    warnAboutWaiting();
                }
                synchronized (state) {
                    running = false;
                    input.discard();
                }
            }
        }

        /** Remembers the newest thread of the remote process, to tell the threads of the block from the rest. */
        private void markThreads() {
            threadsMarked = false;
            try {
                shell.eval(MARK_THREADS);
                threadsMarked = !isInterrupted();
            } catch (RuntimeException e) {
                // The remote process is gone or was stopped. The block reports that.
            }
        }

        /**
         * After an interrupt: the text to add to the error when threads that the block started still
         * run, as they do after a deadlock between them. Empty when there are none or it cannot be told.
         */
        private String threadsLeft() {
            synchronized (state) {
                // From here on, no stop of jshell reaches the question below.
                running = false;
            }
            if (!threadsMarked) {
                return "";
            }
            String[] answer = new String[1];
            Thread asker = new Thread(() -> {
                try {
                    for (SnippetEvent event : shell.eval(COUNT_NEW_THREADS)) {
                        if (event.causeSnippet() == null) {
                            answer[0] = event.value();
                            shell.drop(event.snippet());
                        }
                    }
                } catch (RuntimeException e) {
                    // The remote process is gone: there is nothing left to say.
                }
            }, "tinker-threads");
            asker.setDaemon(true);
            asker.start();
            try {
                asker.join(THREAD_CHECK_LIMIT);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                return "";
            }
            if (asker.isAlive()) {
                // The remote process cannot answer: a thread of the block holds something it needs.
                synchronized (state) {
                    killed = true;
                }
                shell.close();
                restart();
                return "\nThe code did not stop. " + LOST;
            }
            return answer[0] != null && !"0".equals(answer[0]) ? THREADS_LEFT : "";
        }

        /** A block with a package line cannot run here. Nothing of it is evaluated. */
        private void refusePackage(String code, int line) {
            String[] lines = code.split("\n", -1);
            String shown = lines[line - 1].strip();
            output.send(Json.object("type", "error", "kind", "PackageNotSupported", "line", line, "text",
                    "Tinker cannot run a block with a package line, like \"" + shown + "\". "
                            + "It runs the code of a block as it is, without packages. "
                            + "Remove that line and run the block again."));
        }

        /**
         * The snippet has returned. From here an interrupt has nothing left to stop. Without this the
         * stop would go on until the block ends, and a block that waits to report to a slow reader
         * would be taken for code that did not stop.
         */
        private void markStopLanded() {
            synchronized (state) {
                evalReturned = true;
                if (interrupted) {
                    stopLanded = true;
                }
            }
        }

        private boolean isInterrupted() {
            synchronized (state) {
                return interrupted;
            }
        }

        /**
         * Stops the snippet that runs. Called from the thread that reads messages. The stop of jshell
         * is repeated until the block ends, because one may come too early, before the snippet started.
         */
        void interrupt() {
            int mine;
            synchronized (state) {
                if (!running || interrupted) {
                    return;
                }
                interrupted = true;
                // The snippet may have returned already, and the block is only reporting: nothing to stop.
                stopLanded = evalReturned;
                mine = generation;
                output.afterInterrupt(true);
            }
            Thread stopper = new Thread(() -> stopRepeatedly(mine), "tinker-interrupt");
            stopper.setDaemon(true);
            stopper.start();
        }

        private void stopRepeatedly(int mine) {
            long begin = System.nanoTime();
            JShell target;
            for (;;) {
                // Under the lock, so a stop never lands in the block that comes next.
                synchronized (state) {
                    if (!running || generation != mine || stopLanded) {
                        return;
                    }
                    if ((System.nanoTime() - begin) / 1_000_000 >= KILL_AFTER) {
                        // Code that catches the stop, or waits for a lock that a thread holds: end the process.
                        killed = true;
                        target = shell;
                        break;
                    }
                    try {
                        shell.stop();
                    } catch (RuntimeException e) {
                        // The remote process is gone: the run ends by itself.
                    }
                }
                try {
                    Thread.sleep(STOP_REPEAT);
                } catch (InterruptedException e) {
                    return;
                }
            }
            target.close();
        }

        private void reportInterrupted(int number, Piece piece, String note) {
            output.send(Json.object("type", "error", "kind", "Interrupted", "line", piece.startLine, "text",
                    "Interrupted\n    at (block " + number + ", line " + piece.startLine + ")" + note));
        }

        private boolean wasKilled() {
            synchronized (state) {
                return killed;
            }
        }

        /** The block ended the Java process of the session. Say how, as well as the source tells. */
        private void reportEnded(Piece piece) {
            String text;
            if (!piece.source.contains("exit(")) {
                text = "The Java process of the session ended, for example by Runtime.halt, by no memory left or by a kill. "
                        + LOST;
            } else {
                text = "The program called System.exit" + exitCode(piece.source) + ". " + LOST;
            }
            output.send(Json.object("type", "error", "kind", "SystemExit", "line", piece.startLine, "text", text));
        }

        /** `(3)` when the first call of exit has a number in it, else an empty text. */
        private static String exitCode(String source) {
            int open = source.indexOf("exit(") + 5;
            int close = source.indexOf(')', open);
            if (close < 0) {
                return "";
            }
            String argument = source.substring(open, close).trim();
            if (argument.isEmpty() || !argument.matches("-?[0-9]+")) {
                return "";
            }
            return "(" + argument + ")";
        }


        /** Cuts a block into snippets that are complete alone. What cannot be cut stays as the last piece. */
        private List<Piece> split(String code) {
            SourceCodeAnalysis analysis = shell.sourceCodeAnalysis();
            List<Piece> pieces = new ArrayList<>();
            String rest = code;
            int line = 1;
            while (!rest.isBlank()) {
                SourceCodeAnalysis.CompletionInfo info = analysis.analyzeCompletion(rest);
                SourceCodeAnalysis.Completeness completeness = info.completeness();
                if (completeness == SourceCodeAnalysis.Completeness.EMPTY) {
                    break;
                }
                boolean whole = !completeness.isComplete() || info.source() == null;
                pieces.add(piece(whole ? rest : info.source(), line));
                if (whole) {
                    break;
                }
                String remaining = info.remaining();
                line += countLines(rest, rest.length() - remaining.length());
                rest = remaining;
            }
            return pieces;
        }

        /** Jshell numbers the lines of a snippet from its first character that is not a space. */
        private static Piece piece(String source, int line) {
            int start = 0;
            while (start < source.length() && Character.isWhitespace(source.charAt(start))) {
                start++;
            }
            return new Piece(source.substring(start), line + countLines(source, start));
        }

        private static int countLines(String text, int end) {
            int count = 0;
            for (int i = 0; i < end; i++) {
                if (text.charAt(i) == '\n') {
                    count++;
                }
            }
            return count;
        }

        private boolean evaluate(int number, Piece piece, boolean last) {
            if (isInterrupted()) {
                reportInterrupted(number, piece, wasKilled() ? "" : threadsLeft());
                return false;
            }
            warnAboutModifiers(piece);
            List<SnippetEvent> events = null;
            synchronized (state) {
                evalReturned = false;
            }
            try {
                events = shell.eval(piece.source);
            } catch (IllegalStateException closed) {
                // The Java process is gone, or the stop below closed the shell.
            }
            markStopLanded();
            if (wasKilled()) {
                restart();
                reportInterrupted(number, piece, "\nThe code did not stop. " + LOST);
                return false;
            }
            if (events == null || ended.get()) {
                restart();
                reportEnded(piece);
                return false;
            }
            if (isInterrupted()) {
                reportInterrupted(number, piece, threadsLeft());
                return false;
            }
            SnippetEvent own = null;
            for (SnippetEvent event : events) {
                if (event.causeSnippet() == null) {
                    own = event;
                }
            }
            if (own == null) {
                return true;
            }
            origins.put(own.snippet().id(), new Origin(number, piece.startLine));
            if (own.status() == Snippet.Status.REJECTED) {
                reportCompileError(piece, own.snippet());
                return false;
            }
            for (SnippetEvent event : events) {
                if (event != own) {
                    warnAboutDependent(event);
                }
            }
            if (own.status() == Snippet.Status.RECOVERABLE_DEFINED
                    || own.status() == Snippet.Status.RECOVERABLE_NOT_DEFINED) {
                waiting.add(own.snippet());
            }
            if (own.exception() != null) {
                reportException(number, piece, own.exception());
                return false;
            }
            defined.add(own.snippet());
            if (last && own.value() != null && showsValue(own.snippet())) {
                output.send(Json.object("type", "value", "bundle",
                        Map.of("text/plain", Values.format(own.value()))));
            }
            return true;
        }

        // ------------------------------------------------------ modifiers

        /**
         * Before a declaration outside a class whose modifier jshell accepts without meaning it
         * (`final`, `volatile`, `synchronized` or `abstract` on a variable, `abstract` on a method).
         * Says so on stderr, one line for each modifier.
         */
        private void warnAboutModifiers(Piece piece) {
            List<String> modifiers = Modifiers.leading(piece.source);
            if (!modifiers.contains("final") && !modifiers.contains("volatile")
                    && !modifiers.contains("synchronized") && !modifiers.contains("abstract")) {
                return;
            }
            boolean variable = declares(piece, Snippet.Kind.VAR);
            boolean method = !variable && declares(piece, Snippet.Kind.METHOD);
            for (String modifier : modifiers) {
                String note = variable ? noteForVariable(modifier) : method ? noteForMethod(modifier) : null;
                if (note != null) {
                    output.write("stderr", note + " (line " + piece.startLine + ")\n");
                }
            }
        }

        private static String noteForVariable(String modifier) {
            switch (modifier) {
                case "final":
                    return "Note: \"final\" is ignored on a variable outside a class in this "
                            + "session, so it can be changed. Put it inside a class (a field) and Java enforces it.";
                case "volatile":
                    return "Note: \"volatile\" is ignored on a variable outside a class in this "
                            + "session, so threads may not behave as in a real class. Put it inside a class "
                            + "(a field) and it works like normal Java.";
                case "synchronized":
                    return "Note: \"synchronized\" is not allowed on a variable in Java and is ignored here. "
                            + "Use a synchronized method or block inside a class to protect it.";
                case "abstract":
                    return "Note: \"abstract\" is not allowed on a variable in Java and is ignored here.";
                default:
                    return null;
            }
        }

        private static String noteForMethod(String modifier) {
            // Jshell refuses `synchronized` on a method itself, and the error carries the advice.
            return modifier.equals("abstract")
                    ? "Note: \"abstract\" is not allowed on a method outside a class in this session. "
                            + "Put it inside an abstract class (abstract class Shape { abstract double area(); })."
                    : null;
        }

        /** True when the source declares something of this kind (not a statement or a type). */
        private boolean declares(Piece piece, Snippet.Kind kind) {
            try {
                for (Snippet snippet : shell.sourceCodeAnalysis().sourceToSnippets(piece.source)) {
                    if (snippet.kind() == kind) {
                        return true;
                    }
                }
            } catch (RuntimeException e) {
                // The source cannot be read as a declaration. Jshell reports what is wrong.
            }
            return false;
        }

        /** The advice for a method that jshell refused because of `synchronized`, or an empty text. */
        private static String adviceFor(Piece piece, Snippet snippet) {
            // Jshell does not make a method of what it refuses, so the snippet is ERRONEOUS.
            boolean declaration = snippet.kind() == Snippet.Kind.METHOD || snippet.kind() == Snippet.Kind.ERRONEOUS;
            return declaration && Modifiers.leading(piece.source).contains("synchronized")
                    ? "\n" + Modifiers.SYNCHRONIZED_ADVICE : "";
        }

        // ------------------------------------------------------ compile errors

        /** Sends the errors of jshell for a snippet that was rejected: the message, the line and a caret. */
        private void reportCompileError(Piece piece, Snippet snippet) {
            List<Diag> errors = shell.diagnostics(snippet).filter(Diag::isError)
                    .sorted(Comparator.comparingLong(Diag::getPosition)).collect(Collectors.toList());
            if (errors.isEmpty()) {
                output.send(Json.object("type", "error", "kind", "CompileError", "line", piece.startLine,
                        "text", "The code was not accepted." + adviceFor(piece, snippet)));
                return;
            }
            StringBuilder text = new StringBuilder();
            int firstLine = piece.startLine;
            for (int i = 0; i < errors.size() && i < MAX_ERRORS; i++) {
                int line = describeError(text, piece, errors.get(i), i > 0);
                if (i == 0) {
                    firstLine = line;
                }
            }
            if (errors.size() > MAX_ERRORS) {
                text.append("\n\n... and ").append(errors.size() - MAX_ERRORS).append(" more errors");
            }
            text.append(adviceFor(piece, snippet));
            output.send(Json.object("type", "error", "kind", "CompileError", "line", firstLine, "text", text.toString()));
        }

        /** Writes one error as: message, the source line, a caret under the place, then the details. Returns its block line. */
        private int describeError(StringBuilder text, Piece piece, Diag error, boolean prefixLine) {
            String source = piece.source;
            int position = (int) Math.max(0, Math.min(error.getPosition(), source.length()));
            int lineStart = source.lastIndexOf('\n', position - 1) + 1;
            int lineEnd = source.indexOf('\n', position);
            if (lineEnd < 0) {
                lineEnd = source.length();
            }
            // An error at the very end, after the last newline, belongs to the last line with text.
            while (source.substring(lineStart, lineEnd).trim().isEmpty() && lineStart > 0) {
                lineEnd = lineStart - 1;
                lineStart = source.lastIndexOf('\n', lineEnd - 1) + 1;
                position = lineEnd;
            }
            String sourceLine = source.substring(lineStart, lineEnd);
            if (sourceLine.endsWith("\r")) {
                sourceLine = sourceLine.substring(0, sourceLine.length() - 1);
            }
            int column = Math.min(position - lineStart, sourceLine.length());
            int line = piece.startLine + countLines(source, lineStart);
            StringBuilder caret = new StringBuilder();
            for (int i = 0; i < column; i++) {
                caret.append(sourceLine.charAt(i) == '\t' ? '\t' : ' ');
            }
            caret.append('^');
            String[] message = error.getMessage(Locale.ENGLISH).replace("java.lang.", "").split("\n");
            if (prefixLine) {
                text.append("\n\nline ").append(line).append(": ");
            }
            text.append(message[0]).append('\n').append(sourceLine).append('\n').append(caret);
            for (int i = 1; i < message.length; i++) {
                String detail = message[i].trim();
                if (detail.isEmpty() || detail.equals("location: class")) {
                    continue;
                }
                text.append("\n  ").append(detail.replaceFirst(":\\s+", ": "));
            }
            if (String.join("\n", message).contains("access privileges; was public")) {
                text.append("\n  Hint: the types of a block are public here, so write public before it.");
            }
            return line;
        }

        // ----------------------------------------------------------- exceptions

        private void reportException(int number, Piece piece, Exception exception) {
            int[] line = {piece.startLine};
            boolean[] found = {false};
            StringBuilder text = new StringBuilder();
            String kind;
            if (exception instanceof EvalException) {
                kind = shortName(((EvalException) exception).getExceptionClassName());
            } else {
                kind = "UnresolvedReference";
            }
            describeThrown(text, exception, number, line, found);
            Throwable cause = exception.getCause();
            for (int depth = 0; cause != null && depth < MAX_CAUSES; depth++) {
                text.append("\nCaused by: ");
                describeThrown(text, cause, number, line, found);
                cause = cause.getCause();
            }
            output.send(Json.object("type", "error", "kind", kind, "line", line[0], "text", text.toString()));
        }

        /** Writes `Name: message` and the frames. The line of the first frame of this run goes to `line`. */
        private void describeThrown(StringBuilder text, Throwable thrown, int number, int[] line, boolean[] found) {
            String message = thrown.getMessage();
            if (thrown instanceof EvalException) {
                text.append(shortName(((EvalException) thrown).getExceptionClassName()));
                if (message != null && !message.isEmpty()) {
                    text.append(": ").append(Traces.withoutWrapper(message));
                }
            } else if (thrown instanceof UnresolvedReferenceException) {
                text.append(unresolvedMessage(((UnresolvedReferenceException) thrown).getSnippet()));
            } else {
                text.append(message == null ? thrown.getClass().getSimpleName() : message);
            }
            String previous = null;
            int repeats = 0;
            int printed = 0;
            StackTraceElement[] frames = thrown.getStackTrace();
            for (int i = 0; i < frames.length; i++) {
                StackTraceElement frame = frames[i];
                Origin origin = frame.getFileName() != null && frame.getFileName().startsWith("#")
                        ? origins.get(frame.getFileName().substring(1)) : null;
                int blockLine = origin == null ? 0 : origin.startLine + frame.getLineNumber() - 1;
                if (origin != null && origin.run == number && !found[0]) {
                    found[0] = true;
                    line[0] = blockLine;
                }
                String where = origin == null ? "Java library" : "block " + origin.run + ", line " + blockLine;
                String entry = "    at " + callee(frame) + "(" + where + ")";
                if (entry.equals(previous)) {
                    repeats++;
                    continue;
                }
                if (repeats > 0) {
                    appendRepeats(text, previous, repeats);
                    repeats = 0;
                }
                if (printed == MAX_FRAMES) {
                    text.append("\n    ... ").append(frames.length - i).append(" more");
                    return;
                }
                text.append('\n').append(entry);
                previous = entry;
                printed++;
            }
            if (repeats > 0) {
                appendRepeats(text, previous, repeats);
            }
        }

        /** One more equal frame is shown as it is. More are counted. */
        private static void appendRepeats(StringBuilder text, String entry, int repeats) {
            if (repeats == 1) {
                text.append('\n').append(entry);
            } else {
                text.append("\n    ... repeated ").append(repeats).append(" more times");
            }
        }

        private String unresolvedMessage(DeclarationSnippet snippet) {
            List<String> missing = shell.unresolvedDependencies(snippet).collect(Collectors.toList());
            String names = missing.stream().map(item -> item.substring(item.indexOf(' ') + 1))
                    .collect(Collectors.joining(", "));
            return describe(snippet) + " cannot run yet. It uses " + String.join(", ", missing)
                    + ", which is not defined. Define " + names + " first.";
        }

        private static String callee(StackTraceElement frame) {
            String type = frame.getClassName().replace('$', '.');
            String method = frame.getMethodName();
            if (method.startsWith("lambda$")) {
                method = "lambda";
            }
            if (type.isEmpty()) {
                return method;
            }
            return method.isEmpty() ? type : type + "." + method;
        }

        /** `java.util.NoSuchElementException` and `REPL.$JShell$4$MyError` become `NoSuchElementException` and `MyError`. */
        private static String shortName(String className) {
            String name = className.substring(className.lastIndexOf('.') + 1);
            return name.substring(name.lastIndexOf('$') + 1);
        }

        // ------------------------------------------------------------- warnings

        /** After the block: say what is still missing for the snippets that waited for it. */
        private void warnAboutWaiting() {
            List<Snippet> snippets = new ArrayList<>(waiting);
            waiting.clear();
            if (wasKilled() || ended.get()) {
                return;
            }
            for (Snippet snippet : snippets) {
                Snippet.Status status = shell.status(snippet);
                if (status == Snippet.Status.RECOVERABLE_DEFINED
                        || status == Snippet.Status.RECOVERABLE_NOT_DEFINED) {
                    warnAboutMissing(snippet);
                }
            }
        }

        /** A method or class that uses something not defined yet is saved. Say what is missing. */
        private void warnAboutMissing(Snippet snippet) {
            if (!(snippet instanceof DeclarationSnippet)) {
                return;
            }
            DeclarationSnippet declaration = (DeclarationSnippet) snippet;
            List<String> missing = shell.unresolvedDependencies(declaration).collect(Collectors.toList());
            String names = missing.stream().map(item -> item.substring(item.indexOf(' ') + 1))
                    .collect(Collectors.joining(", "));
            String use = snippet.kind() == Snippet.Kind.METHOD ? "call" : "use";
            output.write("stderr", "warning: " + describe(declaration) + " uses " + String.join(", ", missing)
                    + ", which is not defined yet. It is saved. Define " + names + " before you " + use + " "
                    + shortDescribe(declaration) + ".\n");
        }

        /** A new definition can break one made before. Say so. */
        private void warnAboutDependent(SnippetEvent event) {
            Snippet snippet = event.snippet();
            boolean broken = event.status() == Snippet.Status.RECOVERABLE_DEFINED
                    || event.status() == Snippet.Status.RECOVERABLE_NOT_DEFINED
                    || event.status() == Snippet.Status.REJECTED;
            if (!(snippet instanceof DeclarationSnippet) || !broken
                    || event.previousStatus() != Snippet.Status.VALID) {
                return;
            }
            output.write("stderr", "warning: " + describe((DeclarationSnippet) snippet)
                    + " does not work any more after this change. Define it again to fix it.\n");
        }

        /** `method h()` or `class Dog`. */
        private static String describe(DeclarationSnippet snippet) {
            return (snippet.kind() == Snippet.Kind.METHOD ? "method " : snippet.kind() == Snippet.Kind.TYPE_DECL
                    ? "class " : "variable ") + shortDescribe(snippet);
        }

        private static String shortDescribe(DeclarationSnippet snippet) {
            if (snippet instanceof MethodSnippet) {
                return snippet.name() + "(" + ((MethodSnippet) snippet).parameterTypes() + ")";
            }
            return snippet.name();
        }

        /** An expression has a value to show. A declaration or a statement has none. */
        private static boolean showsValue(Snippet snippet) {
            if (snippet.kind() == Snippet.Kind.EXPRESSION) {
                return true;
            }
            return snippet instanceof VarSnippet
                    && ((VarSnippet) snippet).subKind() == Snippet.SubKind.TEMP_VAR_EXPRESSION_SUBKIND;
        }
    }

    // ---------------------------------------------------------------- driver

    /** Reads messages from Tinker and runs the blocks, one at a time. */
    static final class Driver {
        private final Output output;
        private final BlockingQueue<Map<String, Object>> runs = new LinkedBlockingQueue<>();
        private Session session;
        private int runCount;

        Driver(Output output) {
            this.output = output;
        }

        void serve() throws InterruptedException {
            session = new Session(output);
            Thread reader = new Thread(this::readLoop, "tinker-reader");
            reader.setDaemon(true);
            reader.start();
            // A signal that asks the driver to end must take the Java process of the session along.
            Runtime.getRuntime().addShutdownHook(new Thread(session::close, "tinker-shutdown"));
            // Tinker may crash with the pipe still open (for example when a child holds it).
            ProcessHandle.current().parent().ifPresent(
                    parent -> parent.onExit().thenRun(this::leave));
            output.send(Json.object("type", "ready"));
            for (;;) {
                Map<String, Object> message = runs.take();
                handleRun((String) message.get("id"), (String) message.get("code"));
            }
        }

        private void readLoop() {
            try {
                BufferedReader input = new BufferedReader(
                        new InputStreamReader(new FileInputStream(FileDescriptor.in), StandardCharsets.UTF_8), 1 << 16);
                String line;
                while ((line = input.readLine()) != null) {
                    try {
                        dispatch(line);
                    } catch (RuntimeException | StackOverflowError e) {
                        // One bad message must not leave the driver deaf to all the next ones.
                        note("ignored a message that could not be handled: " + e);
                    }
                }
            } catch (IOException e) {
                note("could not read: " + e);
            }
            // Tinker closed the pipe.
            leave();
        }

        /** Leaves even if a block still runs, and ends the Java process of the session first. */
        private void leave() {
            session.close();
            output.flush();
            Runtime.getRuntime().halt(0);
        }

        private void dispatch(String line) {
            Map<String, Object> message;
            try {
                message = Json.parseObject(line);
            } catch (IllegalArgumentException | StackOverflowError e) {
                note("ignored a line that is not a JSON object");
                return;
            }
            Object type = message.get("type");
            if ("run".equals(type)) {
                if (message.get("id") instanceof String && message.get("code") instanceof String) {
                    runs.add(message);
                } else {
                    note("ignored a run message without an id and code");
                }
            } else if ("input".equals(type) && message.get("text") instanceof String) {
                session.input.feedLine((String) message.get("text"));
            } else if ("end-input".equals(type)) {
                session.input.feedEnd();
            } else if ("interrupt".equals(type)) {
                session.interrupt();
            } else {
                note("ignored a message of type " + type);
            }
        }

        private void handleRun(String id, String code) {
            long started = System.nanoTime();
            if (session.restartIfEnded()) {
                runCount = 0;
            }
            runCount++;
            boolean ok = session.run(runCount, code);
            int elapsed = (int) ((System.nanoTime() - started) / 1_000_000);
            output.send(Json.object("type", "done", "id", id, "ok", ok, "n", runCount, "ms", elapsed));
            if (session.takeRestarted()) {
                runCount = 0;
            }
        }

        private void note(String text) {
            PrintStream err = System.err;
            err.println("tinker: " + text);
        }
    }
}
