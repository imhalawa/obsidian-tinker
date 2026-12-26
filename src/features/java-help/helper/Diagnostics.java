import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import javax.tools.Diagnostic;
import javax.tools.JavaFileObject;

/**
 * What is wrong with the current block of a joined note, as javac's analysis finds it. No class file
 * is made and nothing runs.
 */
final class Diagnostics {
	/** From `from` up to `to`, both offsets in the note. */
	record Found(int from, int to, String code, String message) {}

	static List<Found> find(Joiner.Joined joined) {
		var reading = Joiner.analyze(joined);
		var syntax = new LinkedHashSet<Found>();
		var found = new LinkedHashSet<Found>();
		int index = 0;
		for (var problem : reading.problems()) {
			boolean isSyntax = index++ < reading.syntaxProblems();
			if (problem.getKind() != Diagnostic.Kind.ERROR) continue;
			int at = place(joined, problem.getPosition());
			String message = Joiner.clean(problem.getMessage(Locale.ENGLISH));
			if (at < joined.currentStart() || message == null) continue;
			(isSyntax ? syntax : found).add(cover(joined, problem, at, message));
		}
		// As javac does: code with syntax errors is not judged for what it means.
		return List.copyOf(syntax.isEmpty() ? found : syntax);
	}

	/** The note offset of an offset in the joined file, or -1 for what is not from the note. */
	private static int place(Joiner.Joined joined, long offset) {
		// javac puts an error about code that stops early at the very end of the file.
		return offset >= joined.source().length() ? joined.note().length() : joined.toSource((int) offset);
	}

	/**
	 * What javac's range covers in the note, on one line. Over more lines, such as a whole class, it is
	 * the line javac points at. An empty one, as for a missing `;`, takes the character before.
	 */
	private static Found cover(Joiner.Joined joined, Diagnostic<? extends JavaFileObject> problem, int at,
			String message) {
		String note = joined.note();
		long start = problem.getStartPosition();
		long end = problem.getEndPosition();
		int from = place(joined, start);
		if (from < joined.currentStart()) from = at;
		// The end is after the last character, so the place of that character is looked up.
		int to = end > start ? place(joined, end - 1) + 1 : from;
		if (to > lineEnd(note, from)) from = at;
		to = Math.min(to, lineEnd(note, from));
		if (to <= from) {
			while (from > joined.currentStart()
					&& (from >= note.length() || Character.isWhitespace(note.charAt(from)))) from--;
			to = Math.min(from + 1, note.length());
		}
		return new Found(from, to, problem.getCode(), message);
	}

	/** Where the line of `from` ends, before its line break. */
	private static int lineEnd(String note, int from) {
		int end = note.indexOf('\n', from);
		if (end < 0) return note.length();
		return end > 0 && note.charAt(end - 1) == '\r' ? end - 1 : end;
	}
}
