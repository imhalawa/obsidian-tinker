import java.io.BufferedOutputStream;
import java.io.ByteArrayOutputStream;
import java.io.FileDescriptor;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.PrintStream;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;

/**
 * The editor helper. It speaks LSP over stdin and stdout and never runs the user's code.
 * Nothing but protocol messages may go to stdout, so System.out is moved to stderr.
 */
public class TinkerJava {
	static final int METHOD_NOT_FOUND = -32601;

	static InputStream in;
	static OutputStream out;
	static boolean shutdownRequested;
	static final Documents documents = new Documents();
	static final Pending pending = new Pending();

	public static void main(String[] args) throws IOException, InterruptedException {
		out = new BufferedOutputStream(new FileOutputStream(FileDescriptor.out));
		System.setOut(new PrintStream(new FileOutputStream(FileDescriptor.err), true, StandardCharsets.UTF_8));
		in = System.in;
		// An empty one says that input has closed.
		var inbox = new LinkedBlockingQueue<Optional<String>>();
		// Reading has a thread of its own, so a check can wait for typing to pause. Everything else,
		// and all of the compiler's work, stays on this one.
		Thread.ofPlatform().daemon().start(() -> receive(inbox));
		serve(inbox);
	}

	static void receive(BlockingQueue<Optional<String>> inbox) {
		try {
			String body;
			while ((body = readMessage()) != null) inbox.add(Optional.of(body));
		} catch (IOException failure) {
			System.err.println("Input failed: " + failure);
		} finally {
			inbox.add(Optional.empty());
		}
	}

	/** Answers each message as it comes, and checks a text once no message has waited for it long. */
	static void serve(BlockingQueue<Optional<String>> inbox) throws IOException, InterruptedException {
		for (;;) {
			var next = pending.isEmpty()
					? inbox.take()
					: inbox.poll(pending.untilNext(System.nanoTime()), TimeUnit.NANOSECONDS);
			if (next == null) {
				String uri = pending.takeDue(System.nanoTime());
				if (uri != null) publish(uri);
			} else if (next.isEmpty()) {
				return;
			} else {
				try {
					if (handle(next.get())) return;
				} catch (RuntimeException broken) {
					// A message that cannot be read gets no answer. The helper keeps serving.
				}
			}
		}
	}

	/** Tells the client what is wrong with the current block of a text, also when nothing is. */
	static void publish(String uri) throws IOException {
		List<Map<String, Object>> diagnostics;
		try {
			var joined = documents.join(uri);
			// Closed while it waited.
			if (joined == null) return;
			diagnostics = Diagnostics.find(joined).stream().map(found -> found.toLsp(joined.note())).toList();
		} catch (RuntimeException | StackOverflowError | InternalError | AssertionError failure) {
			// javac and JShell can fail on half typed code. What was found in an older text goes, and the
			// next change is checked again.
			System.err.println("The check failed: " + failure);
			diagnostics = List.of();
		}
		var params = new LinkedHashMap<String, Object>();
		params.put("uri", uri);
		if (documents.version(uri) != null) params.put("version", documents.version(uri));
		params.put("diagnostics", diagnostics);
		var message = new LinkedHashMap<String, Object>();
		message.put("jsonrpc", "2.0");
		message.put("method", "textDocument/publishDiagnostics");
		message.put("params", params);
		write(Json.write(message));
	}

	/** Returns true when the helper must stop. */
	static boolean handle(String body) throws IOException {
		if (!(Json.parse(body) instanceof Map<?, ?> message)) return false;
		Object method = message.get("method");
		boolean isRequest = message.containsKey("id");
		if ("exit".equals(method)) {
			System.exit(shutdownRequested ? 0 : 1);
			return true;
		}
		if (!isRequest) {
			String changed = documents.notice(method, message.get("params"));
			if (changed != null) pending.changed(changed, System.nanoTime());
			return false;
		}
		Object id = message.get("id");
		if ("initialize".equals(method)) {
			reply(id, capabilities());
		} else if ("textDocument/completion".equals(method)) {
			reply(id, completion(message.get("params")));
		} else if ("textDocument/hover".equals(method)) {
			reply(id, hover(message.get("params")));
		} else if ("textDocument/signatureHelp".equals(method)) {
			reply(id, signatureHelp(message.get("params")));
		} else if ("shutdown".equals(method)) {
			shutdownRequested = true;
			reply(id, null);
		} else {
			replyError(id, METHOD_NOT_FOUND, "Method not found: " + method);
		}
		return false;
	}

	/** A position of an open text, as a request names it. */
	private record Place(String uri, int line, int character) {
		/** Null for params that do not hold one. */
		static Place of(Object params) {
			return params instanceof Map<?, ?> values && values.get("textDocument") instanceof Map<?, ?> document
					&& document.get("uri") instanceof String uri && values.get("position") instanceof Map<?, ?> position
					&& position.get("line") instanceof BigDecimal line
					&& position.get("character") instanceof BigDecimal character
							? new Place(uri, line.intValue(), character.intValue())
							: null;
		}
	}

	/** What can be written at a place of an open text. Nothing for a request it cannot read. */
	static Map<String, Object> completion(Object params) {
		var items = new ArrayList<Map<String, Object>>();
		try {
			var place = Place.of(params);
			if (place != null) {
				var found = documents.complete(place.uri(), place.line(), place.character());
				for (var item : found.items()) items.add(toLsp(item, items.size(), found.importLine()));
			}
		} catch (RuntimeException | StackOverflowError | AssertionError failure) {
			// javac and JShell can fail on half typed code. The next request reads it again.
			System.err.println("Completion failed: " + failure);
			items.clear();
		}
		var list = new LinkedHashMap<String, Object>();
		// The client asks again as the person types on.
		list.put("isIncomplete", true);
		list.put("items", items);
		return list;
	}

	/** What the name at a place is, or null. The signature is fenced, the text after it is plain. */
	static Map<String, Object> hover(Object params) {
		try {
			var place = Place.of(params);
			if (place == null) return null;
			var found = documents.hover(place.uri(), place.line(), place.character());
			if (found == null) return null;
			String value = "```java\n" + found.signature() + "\n```";
			if (!found.doc().isEmpty()) value += "\n\n" + found.doc();
			String text = documents.text(place.uri());
			var result = new LinkedHashMap<String, Object>();
			result.put("contents", Map.of("kind", "markdown", "value", value));
			result.put("range", Map.of("start", position(text, found.from()), "end", position(text, found.to())));
			return result;
		} catch (RuntimeException | StackOverflowError | AssertionError failure) {
			System.err.println("Hover failed: " + failure);
			return null;
		}
	}

	/** What the call around a place can mean, or null. A parameter is given by its offsets in the label. */
	static Map<String, Object> signatureHelp(Object params) {
		try {
			var place = Place.of(params);
			if (place == null) return null;
			var found = documents.signatures(place.uri(), place.line(), place.character());
			if (found == null) return null;
			var signatures = found.signatures().stream().map(signature -> {
				var one = new LinkedHashMap<String, Object>();
				one.put("label", signature.label());
				one.put("parameters", signature.parameters().stream()
						.map(range -> Map.of("label", List.of(range.from(), range.to())))
						.toList());
				if (!signature.doc().isEmpty()) one.put("documentation", signature.doc());
				return one;
			}).toList();
			var result = new LinkedHashMap<String, Object>();
			result.put("signatures", signatures);
			result.put("activeSignature", found.active());
			result.put("activeParameter", found.parameter());
			return result;
		} catch (RuntimeException | StackOverflowError | AssertionError failure) {
			System.err.println("Signature help failed: " + failure);
			return null;
		}
	}

	private static Map<String, Object> position(String text, int offset) {
		var position = Documents.position(text, offset);
		return Map.of("line", position.get(0), "character", position.get(1));
	}

	/** Positions are in the text that was asked about, as LSP has them. */
	private static Map<String, Object> toLsp(Completion.Item item, int order, int importLine) {
		var result = new LinkedHashMap<String, Object>();
		result.put("label", item.label());
		result.put("kind", item.kind());
		result.put("detail", item.detail());
		// Clients sort by this text, which keeps the order found here.
		result.put("sortText", String.format("%04d", order));
		if (item.imported() != null) {
			var at = Map.of("line", importLine, "character", 0);
			result.put("additionalTextEdits", List.of(Map.of(
					"range", Map.of("start", at, "end", at),
					"newText", "import " + item.imported() + ";\n")));
		}
		return result;
	}

	/**
	 * Only what has a handler is advertised. Beyond the lifecycle that is full text sync and the
	 * requests. Errors are published after each change, for which LSP has no capability.
	 */
	static Map<String, Object> capabilities() {
		var capabilities = new LinkedHashMap<String, Object>();
		capabilities.put("textDocumentSync", 1);
		capabilities.put("completionProvider", Map.of("triggerCharacters", List.of(".")));
		capabilities.put("hoverProvider", true);
		capabilities.put("signatureHelpProvider", Map.of("triggerCharacters", List.of("(", ",")));
		var result = new LinkedHashMap<String, Object>();
		result.put("capabilities", capabilities);
		return result;
	}

	static void reply(Object id, Object result) throws IOException {
		var message = new LinkedHashMap<String, Object>();
		message.put("jsonrpc", "2.0");
		message.put("id", id);
		message.put("result", result);
		write(Json.write(message));
	}

	static void replyError(Object id, int code, String text) throws IOException {
		var error = new LinkedHashMap<String, Object>();
		error.put("code", code);
		error.put("message", text);
		var message = new LinkedHashMap<String, Object>();
		message.put("jsonrpc", "2.0");
		message.put("id", id);
		message.put("error", error);
		write(Json.write(message));
	}

	// ---- framing: Content-Length counts bytes, not characters ----

	static void write(String json) throws IOException {
		byte[] bytes = json.getBytes(StandardCharsets.UTF_8);
		out.write(("Content-Length: " + bytes.length + "\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
		out.write(bytes);
		out.flush();
	}

	/** Returns the next message body, or null when input has closed. */
	static String readMessage() throws IOException {
		int length = -1;
		for (;;) {
			String line = readHeaderLine();
			if (line == null) return null;
			if (line.isEmpty()) {
				if (length >= 0) break;
				continue;
			}
			int colon = line.indexOf(':');
			if (colon > 0 && line.substring(0, colon).trim().equalsIgnoreCase("content-length")) {
				try {
					length = Integer.parseInt(line.substring(colon + 1).trim());
				} catch (NumberFormatException bad) {
					length = -1;
				}
			}
		}
		byte[] body = in.readNBytes(length);
		return body.length < length ? null : new String(body, StandardCharsets.UTF_8);
	}

	static String readHeaderLine() throws IOException {
		var line = new ByteArrayOutputStream();
		int next;
		while ((next = in.read()) >= 0) {
			if (next == '\n') {
				String text = line.toString(StandardCharsets.UTF_8);
				return text.endsWith("\r") ? text.substring(0, text.length() - 1) : text;
			}
			line.write(next);
		}
		return null;
	}

	// ---- a small JSON reader and writer ----

	static final class Json {
		private final String text;
		private int at;

		private Json(String text) {
			this.text = text;
		}

		static Object parse(String text) {
			var reader = new Json(text);
			Object value = reader.value();
			reader.space();
			if (reader.at != text.length()) throw new IllegalArgumentException("Extra text after JSON");
			return value;
		}

		private void space() {
			while (at < text.length() && Character.isWhitespace(text.charAt(at))) at++;
		}

		private char peek() {
			if (at >= text.length()) throw new IllegalArgumentException("Unexpected end of JSON");
			return text.charAt(at);
		}

		private void expect(char wanted) {
			if (peek() != wanted) throw new IllegalArgumentException("Expected " + wanted + " at " + at);
			at++;
		}

		private Object value() {
			space();
			char first = peek();
			if (first == '{') return object();
			if (first == '[') return array();
			if (first == '"') return string();
			if (text.startsWith("true", at)) { at += 4; return Boolean.TRUE; }
			if (text.startsWith("false", at)) { at += 5; return Boolean.FALSE; }
			if (text.startsWith("null", at)) { at += 4; return null; }
			return number();
		}

		private Map<String, Object> object() {
			var map = new LinkedHashMap<String, Object>();
			expect('{');
			space();
			if (peek() == '}') { at++; return map; }
			for (;;) {
				space();
				String key = string();
				space();
				expect(':');
				map.put(key, value());
				space();
				if (peek() == ',') { at++; continue; }
				expect('}');
				return map;
			}
		}

		private List<Object> array() {
			var list = new ArrayList<Object>();
			expect('[');
			space();
			if (peek() == ']') { at++; return list; }
			for (;;) {
				list.add(value());
				space();
				if (peek() == ',') { at++; continue; }
				expect(']');
				return list;
			}
		}

		private String string() {
			expect('"');
			var result = new StringBuilder();
			for (;;) {
				char next = text.charAt(at++);
				if (next == '"') return result.toString();
				if (next != '\\') { result.append(next); continue; }
				char escaped = text.charAt(at++);
				switch (escaped) {
					case 'n' -> result.append('\n');
					case 't' -> result.append('\t');
					case 'r' -> result.append('\r');
					case 'b' -> result.append('\b');
					case 'f' -> result.append('\f');
					case 'u' -> {
						result.append((char) Integer.parseInt(text.substring(at, at + 4), 16));
						at += 4;
					}
					default -> result.append(escaped);
				}
			}
		}

		private BigDecimal number() {
			int start = at;
			while (at < text.length() && "+-.eE0123456789".indexOf(text.charAt(at)) >= 0) at++;
			return new BigDecimal(text.substring(start, at));
		}

		static String write(Object value) {
			var result = new StringBuilder();
			append(result, value);
			return result.toString();
		}

		private static void append(StringBuilder result, Object value) {
			switch (value) {
				case null -> result.append("null");
				case Map<?, ?> map -> {
					result.append('{');
					boolean first = true;
					for (var entry : map.entrySet()) {
						if (!first) result.append(',');
						first = false;
						quote(result, String.valueOf(entry.getKey()));
						result.append(':');
						append(result, entry.getValue());
					}
					result.append('}');
				}
				case List<?> list -> {
					result.append('[');
					for (int index = 0; index < list.size(); index++) {
						if (index > 0) result.append(',');
						append(result, list.get(index));
					}
					result.append(']');
				}
				case String text -> quote(result, text);
				case BigDecimal number -> result.append(number.toPlainString());
				default -> result.append(value);
			}
		}

		private static void quote(StringBuilder result, String text) {
			result.append('"');
			for (int index = 0; index < text.length(); index++) {
				char next = text.charAt(index);
				switch (next) {
					case '"' -> result.append("\\\"");
					case '\\' -> result.append("\\\\");
					case '\n' -> result.append("\\n");
					case '\r' -> result.append("\\r");
					case '\t' -> result.append("\\t");
					default -> {
						if (next < 0x20) result.append(String.format("\\u%04x", (int) next));
						else result.append(next);
					}
				}
			}
			result.append('"');
		}
	}
}
