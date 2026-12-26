import com.sun.source.tree.IdentifierTree;
import com.sun.source.util.TreePath;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;
import javax.lang.model.element.Element;
import javax.tools.Diagnostic;
import javax.tools.JavaFileObject;

/**
 * What is wrong with the current block of a joined note, as javac's analysis finds it. No class file
 * is made and nothing runs.
 */
final class Diagnostics {
	/** From `from` up to `to`, both offsets in the note. */
	record Found(int from, int to, String code, String message) {
		/** As an LSP diagnostic of a text that holds the note. */
		Map<String, Object> toLsp(String note) {
			var diagnostic = new LinkedHashMap<String, Object>();
			diagnostic.put("range", Map.of("start", position(note, from), "end", position(note, to)));
			diagnostic.put("severity", ERROR);
			diagnostic.put("code", code);
			diagnostic.put("source", "javac");
			diagnostic.put("message", message);
			return diagnostic;
		}

		private static Map<String, Object> position(String note, int offset) {
			var position = Documents.position(note, offset);
			return Map.of("line", position.get(0), "character", position.get(1));
		}
	}

	private static final int ERROR = 1;
	private static final String CANNOT_INFER = "compiler.err.cant.infer.local.var.type";

	private static final Pattern MISSING_NAME = Pattern.compile("symbol:\\s+\\w+ ([\\w$]+)");

	static List<Found> find(Joiner.Joined note) {
		var syntax = new LinkedHashSet<Found>();
		var found = new LinkedHashSet<Found>();
		var cuts = note.cuts();
		if (cuts.isEmpty()) {
			check(note, Set.of(), syntax, found);
		} else {
			// Each part is checked as a block of its own after the parts before it.
			var starts = new ArrayList<>(note.blockStarts());
			for (int cut : cuts) {
				check(Joiner.join(note.note().substring(0, cut), starts), note.namesFrom(cut), syntax, found);
				starts.add(cut);
			}
			check(Joiner.join(note.note(), starts), Set.of(), syntax, found);
		}
		// As javac does: code with syntax errors is not judged for what it means.
		return List.copyOf(syntax.isEmpty() ? found : syntax);
	}

	/**
	 * Adds what is wrong in the last block of a joined note. `later` holds the names the block
	 * declares after its end.
	 */
	private static void check(Joiner.Joined note, Set<String> later, Set<Found> syntax, Set<Found> found) {
		var joined = note.forErrors();
		var reading = Joiner.analyze(joined);
		boolean unreadable = false;
		// Pieces javac says something about, whether or not it is shown.
		var explained = new HashSet<Splitter.Piece>();
		int index = 0;
		for (var problem : reading.problems()) {
			boolean isSyntax = index++ < reading.syntaxProblems();
			if (problem.getKind() != Diagnostic.Kind.ERROR) continue;
			int at = place(joined, problem.getPosition());
			String message = Joiner.clean(problem.getMessage(Locale.ENGLISH));
			if (at < joined.currentStart() || message == null) continue;
			explained.add(joined.pieceAt(at));
			if (!isSyntax && (mayBeDeclaredEarlier(joined, problem)
					|| !joined.runsAtOnce(at) && isMissing(problem, message, later))) continue;
			unreadable |= isSyntax;
			(isSyntax ? syntax : found).add(cover(joined, problem, at, message));
		}
		if (unreadable) return;
		found.addAll(untypedVars(joined, reading, explained));
		for (var refused : AsRun.check(joined, reading)) {
			// javac may have said the same of it.
			if (found.stream().noneMatch(one -> one.message().equals(refused.message())
					&& joined.samePiece(one.from(), refused.from()))) found.add(refused);
		}
	}

	/** A broken earlier block is left out, so what it declares looks unknown or out of place. */
	private static boolean mayBeDeclaredEarlier(Joiner.Joined joined, Diagnostic<?> problem) {
		String code = problem.getCode();
		return joined.earlierBroken()
				&& (code.startsWith("compiler.err.cant.resolve") || code.startsWith("compiler.err.non-static"));
	}

	private static boolean isMissing(Diagnostic<?> problem, String message, Set<String> names) {
		if (!problem.getCode().startsWith("compiler.err.cant.resolve")) return false;
		var name = MISSING_NAME.matcher(message);
		return name.find() && names.contains(name.group(1));
	}

	/** A `var` whose type javac cannot find, when nothing else says why. */
	private static List<Found> untypedVars(Joiner.Joined joined, Splitter.Reading reading,
			Set<Splitter.Piece> explained) {
		var names = new HashSet<String>();
		for (int at : joined.unresolvedVars()) names.add(name(joined.pieceAt(at)));
		var untyped = new HashSet<Element>();
		for (var field : Joiner.fields(reading)) {
			if (!names.contains(field.getName().toString())) continue;
			untyped.add(reading.trees().getElement(TreePath.getPath(reading.unit(), field)));
		}
		var found = new ArrayList<Found>();
		for (int at : joined.unresolvedVars()) {
			var piece = joined.pieceAt(at);
			if (at < joined.currentStart() || explained.contains(piece)) continue;
			String name = name(piece);
			// One that takes its value from another such `var` follows from that one. A method or a
			// parameter with the same name is no such `var`.
			boolean follows = Joiner.fields(reading).stream()
					.filter(field -> field.getName().contentEquals(name) && field.getInitializer() != null)
					.anyMatch(field -> {
						var own = reading.trees().getElement(TreePath.getPath(reading.unit(), field));
						return Joiner.holds(field.getInitializer(), tree -> {
							if (!(tree instanceof IdentifierTree)) return false;
							var used = reading.trees().getElement(TreePath.getPath(reading.unit(), tree));
							return used != own && untyped.contains(used);
						});
					});
			if (!follows) {
				found.add(new Found(at, at + "var".length(), CANNOT_INFER, "cannot infer type for variable " + name));
			}
		}
		return found;
	}

	private static String name(Splitter.Piece variable) {
		return variable.declared().get(0).key().substring("variable ".length());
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
