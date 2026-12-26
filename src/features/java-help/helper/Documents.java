import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * The texts the client has open. A text holds a note's blocks one after another, and the
 * `tinker/blocks` notification says on which line each starts. The last block is the current one.
 */
final class Documents {
	private final Map<String, String> texts = new HashMap<>();
	private final Map<String, List<Integer>> startLines = new HashMap<>();

	/** Takes a notification. One it does not know, or cannot read, changes nothing. */
	void notice(Object method, Object params) {
		if (!(params instanceof Map<?, ?> values)) return;
		if ("tinker/blocks".equals(method)) {
			if (values.get("uri") instanceof String uri && values.get("startLines") instanceof List<?> lines) {
				startLines.put(uri, lines.stream()
						.filter(line -> line instanceof BigDecimal)
						.map(line -> ((BigDecimal) line).intValue())
						.toList());
			}
			return;
		}
		if (!(values.get("textDocument") instanceof Map<?, ?> document)
				|| !(document.get("uri") instanceof String uri)) return;
		if ("textDocument/didOpen".equals(method)) {
			if (document.get("text") instanceof String text) texts.put(uri, text);
		} else if ("textDocument/didChange".equals(method)) {
			// Each change holds the whole text, as the helper asks for in its capabilities.
			if (values.get("contentChanges") instanceof List<?> changes && !changes.isEmpty()
					&& changes.get(changes.size() - 1) instanceof Map<?, ?> change
					&& change.get("text") instanceof String text) {
				texts.put(uri, text);
			}
		} else if ("textDocument/didClose".equals(method)) {
			texts.remove(uri);
			startLines.remove(uri);
		}
	}

	/** The open document as one Java file, or null when it is not open. */
	Joiner.Joined join(String uri) {
		String text = texts.get(uri);
		return text == null ? null : Joiner.join(text, blockStarts(text, startLines.getOrDefault(uri, List.of())));
	}

	/** The offset where each block starts. A line that is out of order or outside the text is left out. */
	private static List<Integer> blockStarts(String text, List<Integer> lines) {
		var starts = new ArrayList<Integer>();
		long total = text.chars().filter(c -> c == '\n').count() + 1;
		int before = -1;
		for (int line : lines) {
			if (line < 0 || line < before || line >= total) continue;
			starts.add(offset(text, line, 0));
			before = line;
		}
		if (starts.isEmpty()) starts.add(0);
		return starts;
	}

	/**
	 * The offset of an LSP position, moved inside the text when it is outside. Lines end at `\n`, as
	 * the client counts them, and a `\r` before it is not part of the line.
	 */
	static int offset(String text, int line, int character) {
		int start = 0;
		for (int passed = 0; passed < line; passed++) {
			int end = text.indexOf('\n', start);
			if (end < 0) return text.length();
			start = end + 1;
		}
		int end = text.indexOf('\n', start);
		if (end < 0) end = text.length();
		else if (end > start && text.charAt(end - 1) == '\r') end--;
		return start + Math.max(0, Math.min(character, end - start));
	}

	/** The line and character of an offset, both counted from 0. */
	static List<Integer> position(String text, int offset) {
		int line = 0;
		int start = 0;
		for (int end = text.indexOf('\n'); end >= 0 && end < offset; end = text.indexOf('\n', end + 1)) {
			line++;
			start = end + 1;
		}
		return List.of(line, offset - start);
	}
}
