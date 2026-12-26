import com.sun.source.tree.ClassTree;
import com.sun.source.tree.ExpressionTree;
import com.sun.source.tree.IdentifierTree;
import com.sun.source.tree.LambdaExpressionTree;
import com.sun.source.tree.Tree;
import com.sun.source.tree.VariableTree;
import com.sun.source.util.TreeScanner;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.function.Predicate;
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
	private static final String UNREPORTED = "compiler.err.unreported.exception.need.to.catch.or.throw";
	private static final String CANNOT_INFER = "compiler.err.cant.infer.local.var.type";

	static List<Found> find(Joiner.Joined joined) {
		var reading = Joiner.analyze(joined);
		var syntax = new LinkedHashSet<Found>();
		var found = new LinkedHashSet<Found>();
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
			if (!isSyntax && (mayBeDeclaredEarlier(joined, problem) || thrownByValue(reading, problem))) continue;
			(isSyntax ? syntax : found).add(cover(joined, problem, at, message));
		}
		// As javac does: code with syntax errors is not judged for what it means.
		if (!syntax.isEmpty()) return List.copyOf(syntax);
		found.addAll(untypedVars(joined, reading, explained));
		return List.copyOf(found);
	}

	/** A broken earlier block is left out, so what it declares looks unknown or out of place. */
	private static boolean mayBeDeclaredEarlier(Joiner.Joined joined, Diagnostic<?> problem) {
		String code = problem.getCode();
		return joined.earlierBroken()
				&& (code.startsWith("compiler.err.cant.resolve") || code.startsWith("compiler.err.non-static"));
	}

	/** The value of a variable may throw a checked exception, as JShell allows. A body in it may not. */
	private static boolean thrownByValue(Splitter.Reading reading, Diagnostic<?> problem) {
		if (!problem.getCode().equals(UNREPORTED)) return false;
		Predicate<Tree> around = tree -> {
			var positions = reading.trees().getSourcePositions();
			return positions.getStartPosition(reading.unit(), tree) <= problem.getPosition()
					&& problem.getPosition() < positions.getEndPosition(reading.unit(), tree);
		};
		return fields(reading).stream()
				.map(VariableTree::getInitializer)
				.anyMatch(value -> value != null && around.test(value) && !holds(value,
						tree -> (tree instanceof LambdaExpressionTree || tree instanceof ClassTree) && around.test(tree)));
	}

	/** A `var` whose type javac cannot find, when nothing else says why. */
	private static List<Found> untypedVars(Joiner.Joined joined, Splitter.Reading reading,
			Set<Splitter.Piece> explained) {
		var names = new HashSet<String>();
		for (int at : joined.unresolvedVars()) names.add(name(joined.pieceAt(at)));
		var found = new ArrayList<Found>();
		for (int at : joined.unresolvedVars()) {
			var piece = joined.pieceAt(at);
			if (at < joined.currentStart() || explained.contains(piece)) continue;
			String name = name(piece);
			// One that takes its value from another such `var` follows from that one.
			boolean follows = fields(reading).stream()
					.filter(field -> field.getName().contentEquals(name) && field.getInitializer() != null)
					.anyMatch(field -> holds(field.getInitializer(), tree -> tree instanceof IdentifierTree used
							&& names.contains(used.getName().toString())));
			if (!follows) {
				found.add(new Found(at, at + "var".length(), CANNOT_INFER, "cannot infer type for variable " + name));
			}
		}
		return found;
	}

	private static String name(Splitter.Piece variable) {
		return variable.declared().get(0).key().substring("variable ".length());
	}

	/** The fields of the hidden class, which are the note's variables. */
	private static List<VariableTree> fields(Splitter.Reading reading) {
		return reading.unit().getTypeDecls().stream()
				.filter(type -> type instanceof ClassTree hidden && hidden.getSimpleName().contentEquals(Joiner.CLASS))
				.flatMap(type -> ((ClassTree) type).getMembers().stream())
				.filter(member -> member instanceof VariableTree)
				.map(member -> (VariableTree) member)
				.toList();
	}

	/** Whether the tree, or anything inside it, passes the test. */
	private static boolean holds(ExpressionTree root, Predicate<Tree> test) {
		var held = new boolean[1];
		new TreeScanner<Void, Void>() {
			@Override
			public Void scan(Tree tree, Void unused) {
				if (tree == null || held[0]) return null;
				held[0] = test.test(tree);
				return super.scan(tree, unused);
			}
		}.scan(root, null);
		return held[0];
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
