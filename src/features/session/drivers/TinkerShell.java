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
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.io.PrintStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.LinkedBlockingQueue;

public final class TinkerShell {

    /** Longest text sent in one `out` message, in characters. */
    static final int OUTPUT_LIMIT = 65536;
    /** Printed text waits this long (milliseconds) for more text before it goes out. */
    static final long OUTPUT_DELAY = 50;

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
     */
    static final class Output {
        private final OutputStream sink;
        private final Object lock = new Object();
        private final StringBuilder pending = new StringBuilder();
        private String pendingStream = "stdout";
        private long pendingSince;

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
            synchronized (lock) {
                if (pending.length() > 0 && !pendingStream.equals(stream)) {
                    flushPending();
                }
                if (pending.length() == 0) {
                    pendingSince = System.nanoTime();
                }
                pendingStream = stream;
                pending.append(text);
                if (pending.length() >= OUTPUT_LIMIT) {
                    flushPending();
                } else {
                    lock.notifyAll();
                }
            }
        }

        /** Sends one message line, after all text printed so far. */
        void send(String json) {
            synchronized (lock) {
                flushPending();
                writeLine(json);
            }
        }

        void flush() {
            synchronized (lock) {
                flushPending();
            }
        }

        private void flushLoop() {
            synchronized (lock) {
                for (;;) {
                    try {
                        if (pending.length() == 0) {
                            lock.wait();
                            continue;
                        }
                        long waitMillis = OUTPUT_DELAY - (System.nanoTime() - pendingSince) / 1_000_000;
                        if (waitMillis > 0) {
                            lock.wait(waitMillis);
                        } else {
                            flushPending();
                        }
                    } catch (InterruptedException e) {
                        return;
                    }
                }
            }
        }

        /** Must hold the lock. Writes the waiting text in messages of at most OUTPUT_LIMIT characters. */
        private void flushPending() {
            int start = 0;
            int length = pending.length();
            while (start < length) {
                int end = Math.min(length, start + OUTPUT_LIMIT);
                if (end < length && Character.isHighSurrogate(pending.charAt(end - 1))) {
                    end--;
                }
                StringBuilder line = new StringBuilder(end - start + 48);
                line.append("{\"type\":\"out\",\"stream\":\"").append(pendingStream).append("\",\"text\":");
                Json.quote(line, pending.subSequence(start, end));
                line.append('}');
                writeLine(line.toString());
                start = end;
            }
            pending.setLength(0);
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

    // ---------------------------------------------------------------- driver

    /** Reads messages from Tinker and runs the blocks, one at a time. */
    static final class Driver {
        private static final Object STOP = new Object();

        private final Output output;
        private final BlockingQueue<Object> runs = new LinkedBlockingQueue<>();
        private int runCount;

        Driver(Output output) {
            this.output = output;
        }

        void serve() throws InterruptedException {
            Thread reader = new Thread(this::readLoop, "tinker-reader");
            reader.setDaemon(true);
            reader.start();
            output.send(Json.object("type", "ready"));
            for (;;) {
                Object next = runs.take();
                if (next == STOP) {
                    output.flush();
                    return;
                }
                @SuppressWarnings("unchecked")
                Map<String, Object> message = (Map<String, Object>) next;
                handleRun((String) message.get("id"), (String) message.get("code"));
            }
        }

        private void readLoop() {
            try {
                BufferedReader input = new BufferedReader(
                        new InputStreamReader(new FileInputStream(FileDescriptor.in), StandardCharsets.UTF_8), 1 << 16);
                String line;
                while ((line = input.readLine()) != null) {
                    dispatch(line);
                }
            } catch (IOException e) {
                note("could not read: " + e);
            }
            // Tinker closed the pipe. Leave even if a block still runs.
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
            } else {
                note("ignored a message of type " + type);
            }
        }

        private void handleRun(String id, String code) {
            long started = System.nanoTime();
            runCount++;
            int elapsed = (int) ((System.nanoTime() - started) / 1_000_000);
            output.send(Json.object("type", "done", "id", id, "ok", Boolean.TRUE, "n", runCount, "ms", elapsed));
        }

        private void note(String text) {
            PrintStream err = System.err;
            err.println("tinker: " + text);
        }
    }
}
