import com.sun.source.tree.AnnotatedTypeTree;
import com.sun.source.tree.ArrayTypeTree;
import com.sun.source.tree.ClassTree;
import com.sun.source.tree.CompilationUnitTree;
import com.sun.source.tree.ExpressionStatementTree;
import com.sun.source.tree.ImportTree;
import com.sun.source.tree.MethodTree;
import com.sun.source.tree.ParameterizedTypeTree;
import com.sun.source.tree.SwitchTree;
import com.sun.source.tree.Tree;
import com.sun.source.tree.VariableTree;
import com.sun.source.util.JavacTask;
import com.sun.source.util.Trees;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;
import javax.lang.model.element.Modifier;
import javax.tools.Diagnostic;
import javax.tools.DiagnosticCollector;
import javax.tools.JavaCompiler;
import javax.tools.JavaFileObject;
import javax.tools.SimpleJavaFileObject;
import javax.tools.StandardJavaFileManager;
import javax.tools.StandardLocation;
import javax.tools.ToolProvider;
import jdk.jshell.JShell;
import jdk.jshell.SourceCodeAnalysis;

/**
 * Cuts a Java block into pieces and says what each one is. It cuts where the Run button cuts, with
 * JShell's analyzeCompletion. It reads the code and never runs or compiles any of it into classes.
 */
final class Splitter {
	enum Kind { IMPORT, DECLARATION, STATEMENT }

	enum Member { IMPORT, VARIABLE, METHOD, TYPE }

	/**
	 * One name a piece declares. Offsets are in the piece's text. `staticAt` is where the member
	 * starts when it is not static yet, `nameAt` is where a variable's name is, and `varAt` is where
	 * its `var` is. Each is -1 when there is none.
	 */
	record Declared(Member member, String key, int staticAt, int nameAt, int varAt) {
		String name() {
			int parameters = key.indexOf('(');
			return key.substring(key.indexOf(' ') + 1, parameters < 0 ? key.length() : parameters);
		}

		/** Whether one of two declarations takes the place of the other. */
		boolean sameAs(Declared other) {
			if (member != Member.METHOD || other.member != Member.METHOD) return key.equals(other.key);
			if (!name().equals(other.name())) return false;
			var mine = parameters();
			var theirs = other.parameters();
			if (mine.length != theirs.length) return false;
			// A type may be written in full in one of them and not in the other.
			for (int index = 0; index < mine.length; index++) {
				if (!mine[index].equals(theirs[index]) && !mine[index].endsWith("." + theirs[index])
						&& !theirs[index].endsWith("." + mine[index])) return false;
			}
			return true;
		}

		private String[] parameters() {
			return key.substring(key.indexOf('(') + 1, key.length() - 1).split(",", -1);
		}
	}

	/**
	 * `text` is the block's own text from `start`, with spaces for the modifiers JShell ignores on a
	 * variable. `broken` means javac cannot read it.
	 * `missingSemicolon` means JShell accepts it and javac wants a `;` after it. `bare` is an
	 * expression that is no statement to javac, such as `x + 1`, which JShell accepts.
	 */
	record Piece(Kind kind, String text, int start, boolean broken, boolean missingSemicolon,
			boolean bare, List<Declared> declared) {}

	/**
	 * What javac read: the tree, where things are in it, and what is wrong. The first `syntaxProblems`
	 * of the problems came from reading the text, and the rest from any analysis after it.
	 */
	record Reading(JavacTask task, CompilationUnitTree unit, Trees trees,
			List<Diagnostic<? extends JavaFileObject>> problems, int syntaxProblems) {}

	private static final String SEMICOLON = "\n;";
	private static final String MEMBERS = "class $P {\n";
	private static final String STATEMENTS = "class $P { void $m() {\n";
	private static final Set<String> IGNORED_ON_VARIABLES =
			Set.of("public", "protected", "private", "static", "final", "transient", "volatile");
	private static final JavaCompiler compiler = ToolProvider.getSystemJavaCompiler();
	private static StandardJavaFileManager files;
	private static SourceCodeAnalysis analysis;

	private static final Map<String, List<Piece>> cache = new LinkedHashMap<>(64, 0.75f, true) {
		@Override
		protected boolean removeEldestEntry(Map.Entry<String, List<Piece>> eldest) {
			return size() > 128;
		}
	};

	static List<Piece> split(String block) {
		return cache.computeIfAbsent(block, Splitter::cut);
	}

	/** A block with a package line runs alone. */
	static boolean hasPackage(String block) {
		return startsWithWord(block, codeStart(block, 0), "package");
	}

	/** Compiles one source in memory, with no class path, source path or annotation processors. */
	static Reading read(String source) {
		try {
			if (files == null) {
				files = compiler.getStandardFileManager(null, Locale.ENGLISH, StandardCharsets.UTF_8);
				// Set, not left out: the default is the working folder, which holds the helper's files.
				files.setLocation(StandardLocation.CLASS_PATH, List.of());
				files.setLocation(StandardLocation.SOURCE_PATH, List.of());
			}
			var problems = new DiagnosticCollector<JavaFileObject>();
			var options = List.of("-proc:none", "-XDshould-stop.ifError=FLOW");
			var task = (JavacTask) compiler.getTask(null, files, problems, options, null, List.of(new Source(source)));
			var unit = task.parse().iterator().next();
			return new Reading(task, unit, Trees.instance(task), problems.getDiagnostics(),
					problems.getDiagnostics().size());
		} catch (IOException failure) {
			throw new UncheckedIOException(failure);
		}
	}

	private static final class Source extends SimpleJavaFileObject {
		private final String text;

		Source(String text) {
			super(URI.create("string:///Note.java"), Kind.SOURCE);
			this.text = text;
		}

		@Override
		public CharSequence getCharContent(boolean ignoreEncodingErrors) {
			return text;
		}
	}

	private static List<Piece> cut(String block) {
		String code = withoutPackage(block);
		var pieces = new ArrayList<Piece>();
		int at = 0;
		while (at < code.length()) {
			String rest = code.substring(at);
			if (rest.isBlank()) break;
			var info = analysis().analyzeCompletion(rest);
			var completeness = info.completeness();
			if (completeness == SourceCodeAnalysis.Completeness.EMPTY) break;
			int end = code.length();
			// What JShell cannot cut stays as the last piece.
			if (completeness.isComplete() && info.source() != null) {
				String remaining = info.remaining();
				if (remaining.length() < rest.length() && rest.endsWith(remaining)) end -= remaining.length();
			}
			int start = at;
			while (Character.isWhitespace(code.charAt(start))) start++;
			pieces.add(label(code.substring(start, end), start));
			at = end;
		}
		return List.copyOf(pieces);
	}

	private static SourceCodeAnalysis analysis() {
		if (analysis == null) {
			// The local engine starts no second Java process. Only the analysis is ever used.
			analysis = JShell.builder().executionEngine("local").build().sourceCodeAnalysis();
		}
		return analysis;
	}

	/** JShell cannot cut a block that has a package line, so the line becomes spaces. */
	private static String withoutPackage(String block) {
		int after = afterPackage(block);
		if (after == 0) return block;
		int start = codeStart(block, 0);
		return block.substring(0, start) + " ".repeat(after - start) + block.substring(after);
	}

	/** The offset after the `;` of a block's package line, or 0 when it has none. */
	static int afterPackage(String block) {
		int start = codeStart(block, 0);
		if (!startsWithWord(block, start, "package")) return 0;
		int end = start + "package".length();
		for (;;) {
			end = codeStart(block, end);
			while (end < block.length() && Character.isJavaIdentifierPart(block.charAt(end))) end++;
			int dot = codeStart(block, end);
			if (dot >= block.length() || block.charAt(dot) != '.') break;
			end = dot + 1;
		}
		int semicolon = codeStart(block, end);
		// Without its semicolon the line stays, so javac can say that one is missing.
		return semicolon >= block.length() || block.charAt(semicolon) != ';' ? 0 : semicolon + 1;
	}

	/** The first offset from `from` that is not white space or a comment. */
	static int codeStart(String text, int from) {
		int at = from;
		while (at < text.length()) {
			if (Character.isWhitespace(text.charAt(at))) {
				at++;
			} else if (text.startsWith("//", at)) {
				int end = text.indexOf('\n', at);
				at = end < 0 ? text.length() : end;
			} else if (text.startsWith("/*", at)) {
				int end = text.indexOf("*/", at + 2);
				at = end < 0 ? text.length() : end + 2;
			} else {
				break;
			}
		}
		return at;
	}

	private static boolean startsWithWord(String text, int at, String word) {
		int after = at + word.length();
		return text.startsWith(word, at)
				&& (after >= text.length() || !Character.isJavaIdentifierPart(text.charAt(after)));
	}

	// ---- labelling ----

	private static Piece label(String text, int start) {
		if (startsWithWord(text, codeStart(text, 0), "import")) return importPiece(text, start);
		String bare = withoutIgnoredModifiers(text);
		if (!bare.equals(text) && !bare.isBlank()) {
			var piece = classify(bare, start);
			if (isForVariables(piece)) return piece;
		}
		return classify(text, start);
	}

	/** JShell keeps the modifiers of a type and of a method, so `final class` stays final. */
	private static boolean isForVariables(Piece piece) {
		if (piece.broken()) return piece.kind() == Kind.STATEMENT;
		return !piece.declared().isEmpty()
				&& piece.declared().stream().allMatch(declared -> declared.member() == Member.VARIABLE);
	}

	/** The modifiers in front of a piece that JShell ignores become spaces, so every offset stays. */
	private static String withoutIgnoredModifiers(String text) {
		var bare = new StringBuilder(text);
		int at = codeStart(text, 0);
		while (at < text.length()) {
			if (text.charAt(at) == '@') {
				at = afterAnnotation(text, at);
			} else {
				int end = wordEnd(text, at);
				if (!IGNORED_ON_VARIABLES.contains(text.substring(at, end))) break;
				for (int index = at; index < end; index++) bare.setCharAt(index, ' ');
				at = end;
			}
			at = codeStart(text, at);
		}
		return bare.toString();
	}

	private static int wordEnd(String text, int at) {
		while (at < text.length() && Character.isJavaIdentifierPart(text.charAt(at))) at++;
		return at;
	}

	/** Where the annotation that starts at `at` ends, with its name in full and its arguments. */
	private static int afterAnnotation(String text, int at) {
		int end = wordEnd(text, codeStart(text, at + 1));
		int next = codeStart(text, end);
		while (next < text.length() && text.charAt(next) == '.') {
			end = wordEnd(text, codeStart(text, next + 1));
			next = codeStart(text, end);
		}
		if (next >= text.length() || text.charAt(next) != '(') return end;
		int depth = 0;
		for (at = next; at < text.length(); at = codeStart(text, at + 1)) {
			char found = text.charAt(at);
			if (found == '(') depth++;
			else if (found == ')' && --depth == 0) return at + 1;
			else if (found == '"' || found == '\'') {
				// To the quote that closes it, past any escaped one.
				for (at++; at < text.length() && text.charAt(at) != found; at++) {
					if (text.charAt(at) == '\\') at++;
				}
			}
		}
		return text.length();
	}

	private static Piece classify(String text, int start) {
		for (String added : new String[] {"", SEMICOLON}) {
			var members = readMembers(text + added);
			if (members.clean() && !members.trees().isEmpty() && members.trees().stream().allMatch(Splitter::isMember)) {
				return piece(Kind.DECLARATION, text, start, false, !added.isEmpty(), members);
			}
			var statements = readStatements(text + added);
			// A bare expression like `1 + 2` is "not a statement" to javac, and JShell shows its value.
			if (statements.clean() && !statements.trees().isEmpty()) {
				boolean variables = statements.trees().stream().allMatch(tree -> tree instanceof VariableTree variable
						// `var _ = 5` names nothing, so there is nothing a later block could use.
						&& !variable.getName().isEmpty());
				boolean noSemicolon = !added.isEmpty();
				if (variables) return piece(Kind.DECLARATION, text, start, false, noSemicolon, statements);
				boolean notStatement = !statements.reading().problems().isEmpty() && statements.trees().size() == 1;
				// A switch whose arms are values is one value to JShell, and needs a `;` as one.
				boolean valueSwitch = notStatement && statements.trees().get(0) instanceof SwitchTree;
				boolean bare = valueSwitch
						|| notStatement && statements.trees().get(0) instanceof ExpressionStatementTree;
				return new Piece(Kind.STATEMENT, text, start, false, noSemicolon || valueSwitch, bare, List.of());
			}
		}
		var members = readMembers(text);
		var first = members.trees().isEmpty() ? null : members.trees().get(0);
		// A method needs a name. javac reads a call that misses its `;` as a method without one.
		boolean declaration = first instanceof ClassTree || first instanceof MethodTree method
				&& method.getReturnType() != null && !method.getName().contentEquals("<error>");
		return declaration
				? piece(Kind.DECLARATION, text, start, true, false, members)
				: new Piece(Kind.STATEMENT, text, start, true, false, false, List.of());
	}

	private static Piece importPiece(String text, int start) {
		for (String added : new String[] {"", SEMICOLON}) {
			var reading = read(text + added);
			if (!reading.problems().isEmpty()) continue;
			var declared = new ArrayList<Declared>();
			for (ImportTree tree : reading.unit().getImports()) {
				String name = tree.getQualifiedIdentifier().toString();
				String simple = name.substring(name.lastIndexOf('.') + 1);
				// Only a single type import takes a name that a later one can take back.
				if (!tree.isModule() && !tree.isStatic() && !simple.equals("*")) {
					declared.add(new Declared(Member.IMPORT, "import " + simple, -1, -1, -1));
				}
			}
			return new Piece(Kind.IMPORT, text, start, false, !added.isEmpty(), false, declared);
		}
		return new Piece(Kind.IMPORT, text, start, true, false, false, List.of());
	}

	/** The trees of one piece read inside a wrapper, and where the piece starts in that source. */
	private record Wrapped(Reading reading, List<? extends Tree> trees, int prefix, String text) {
		boolean clean() {
			// The only error let through is the one a bare expression gives.
			return reading.problems().stream().allMatch(problem -> problem.getCode().equals("compiler.err.not.stmt"));
		}
	}

	private static Wrapped readMembers(String text) {
		var reading = read(MEMBERS + text + "\n}");
		var types = reading.unit().getTypeDecls();
		List<? extends Tree> trees = types.isEmpty() || !(types.get(0) instanceof ClassTree wrapper)
				? List.of()
				: wrapper.getMembers();
		return new Wrapped(reading, trees, MEMBERS.length(), text);
	}

	private static Wrapped readStatements(String text) {
		var reading = read(STATEMENTS + text + "\n}}");
		List<? extends Tree> trees = List.of();
		var types = reading.unit().getTypeDecls();
		if (!types.isEmpty() && types.get(0) instanceof ClassTree wrapper && !wrapper.getMembers().isEmpty()
				&& wrapper.getMembers().get(0) instanceof MethodTree method && method.getBody() != null) {
			trees = method.getBody().getStatements();
		}
		return new Wrapped(reading, trees, STATEMENTS.length(), text);
	}

	/** A field, a type or a method. A block of code and a constructor are not. */
	private static boolean isMember(Tree tree) {
		return tree instanceof VariableTree || tree instanceof ClassTree
				|| tree instanceof MethodTree method && method.getReturnType() != null;
	}

	private static Piece piece(Kind kind, String text, int start, boolean broken, boolean missingSemicolon, Wrapped wrapped) {
		var declared = new ArrayList<Declared>();
		for (Tree tree : wrapped.trees()) {
			if (isMember(tree)) declared.add(declared(tree, wrapped));
		}
		return new Piece(kind, text, start, broken, missingSemicolon, false, List.copyOf(declared));
	}

	private static Declared declared(Tree tree, Wrapped wrapped) {
		var positions = wrapped.reading().trees().getSourcePositions();
		int at = (int) positions.getStartPosition(wrapped.reading().unit(), tree) - wrapped.prefix();
		if (tree instanceof ClassTree type) {
			return new Declared(Member.TYPE, "type " + type.getSimpleName(),
					staticAt(type.getModifiers().getFlags(), at), -1, -1);
		}
		if (tree instanceof MethodTree method) {
			// Methods with the same parameters once the types are erased cannot both exist.
			var bounds = new HashMap<String, Tree>();
			for (var variable : method.getTypeParameters()) {
				bounds.put(variable.getName().toString(),
						variable.getBounds().isEmpty() ? null : variable.getBounds().get(0));
			}
			String parameters = method.getParameters().stream()
					.map(parameter -> erased(parameter.getType(), bounds))
					.collect(Collectors.joining(","));
			return new Declared(Member.METHOD, "method " + method.getName() + "(" + parameters + ")",
					staticAt(method.getModifiers().getFlags(), at), -1, -1);
		}
		var variable = (VariableTree) tree;
		String name = variable.getName().toString();
		var initializer = variable.getInitializer();
		long before = initializer == null
				? positions.getEndPosition(wrapped.reading().unit(), variable)
				: positions.getStartPosition(wrapped.reading().unit(), initializer);
		int nameAt = lastWord(wrapped.text(), name, (int) before - wrapped.prefix());
		int varAt = variable.getType() == null ? lastWord(wrapped.text(), "var", nameAt) : -1;
		return new Declared(Member.VARIABLE, "variable " + name,
				staticAt(variable.getModifiers().getFlags(), at), nameAt, varAt);
	}

	/** A type without its type arguments, and with the bound of a type variable in its place. */
	private static String erased(Tree type, Map<String, Tree> bounds) {
		if (type instanceof ParameterizedTypeTree generic) return erased(generic.getType(), bounds);
		if (type instanceof ArrayTypeTree array) return erased(array.getType(), bounds) + "[]";
		if (type instanceof AnnotatedTypeTree annotated) return erased(annotated.getUnderlyingType(), bounds);
		String written = String.valueOf(type);
		if (!bounds.containsKey(written)) return written;
		// The bound may name another type variable, and must not lead back to this one.
		var others = new HashMap<>(bounds);
		var bound = others.remove(written);
		return bound == null ? "Object" : erased(bound, others);
	}

	private static int staticAt(Set<Modifier> flags, int at) {
		return flags.contains(Modifier.STATIC) ? -1 : at;
	}

	static boolean hasWord(String text, String word) {
		return lastWord(text, word, text.length()) >= 0;
	}

	/** Where `word` last stands on its own before `end`, or -1. */
	private static int lastWord(String text, String word, int end) {
		if (end < 0 || word.isEmpty()) return -1;
		for (int at = text.lastIndexOf(word, end - word.length()); at >= 0; at = text.lastIndexOf(word, at - 1)) {
			boolean opens = at == 0 || !Character.isJavaIdentifierPart(text.charAt(at - 1));
			if (opens && startsWithWord(text, at, word)) return at;
			if (at == 0) break;
		}
		return -1;
	}
}
