import com.sun.source.tree.ClassTree;
import com.sun.source.tree.ExpressionTree;
import com.sun.source.tree.LambdaExpressionTree;
import com.sun.source.tree.MethodTree;
import com.sun.source.tree.Tree;
import com.sun.source.tree.VariableTree;
import com.sun.source.util.TreePath;
import com.sun.source.util.TreeScanner;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.function.Predicate;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import javax.tools.Diagnostic;
import javax.lang.model.element.ExecutableElement;
import javax.lang.model.element.NestingKind;
import javax.lang.model.element.TypeElement;
import javax.lang.model.type.ArrayType;
import javax.lang.model.type.DeclaredType;
import javax.lang.model.type.IntersectionType;
import javax.lang.model.type.TypeKind;
import javax.lang.model.type.TypeMirror;
import javax.lang.model.type.TypeVariable;
import javax.lang.model.type.WildcardType;
import javax.lang.model.util.ElementFilter;
import javax.lang.model.util.Elements;

/**
 * Makes one Java file of a note's blocks, for the compiler to read. The last block is the one being
 * edited. Earlier blocks give only their imports and declarations, and a later name replaces an
 * earlier one. The imports are those of the Run session. Imports go on top, declarations become members of a hidden class and statements go
 * into its hidden methods. Nothing here runs any code.
 */
final class Joiner {
	/** The hidden class that holds a note's declarations as members. */
	static final String CLASS = "$Tinker";
	/** Stands for a `var` type that cannot be found. javac then says nothing more about that variable. */
	private static final String UNKNOWN = "$Unknown";
	/** What a block can use without an import: the packages the Run session imports by itself. */
	private static final List<String> SESSION_IMPORTS = List.of("java.io", "java.math", "java.net", "java.nio.file",
			"java.util", "java.util.concurrent", "java.util.function", "java.util.prefs", "java.util.regex",
			"java.util.stream");
	private static final String UNREPORTED = "compiler.err.unreported.exception.need.to.catch.or.throw";
	private static final Pattern OWN_LOCATION = Pattern.compile("\\s*location:\\s+class \\$Tinker");
	private static final Pattern IN_OWN_PLACE = Pattern.compile(" in ((class )?\\$Tinker|method \\$\\w+\\(\\))(?![\\w.])");

	/**
	 * Characters `at` to `at + length` of the joined source. Copied ones come from the note at
	 * `source`. Added ones all stand for that one note offset, or for none when it is -1.
	 */
	private record Span(int at, int length, int source, boolean copied) {}

	/** A piece and where it starts in the note. */
	private record Placed(Splitter.Piece piece, int at, boolean current) {
		int end() {
			return at + piece.text().length();
		}
	}

	/** A piece that goes into the file, and which of its names a later piece has taken. */
	private record Item(Placed placed, Set<Splitter.Declared> replaced) {
		Splitter.Piece piece() {
			return placed.piece();
		}

		/** The note offset of the `var` of a piece that has one. */
		int varAt() {
			return placed.at() + inferred().varAt();
		}

		/** The one `var` variable the piece declares, or null. */
		Splitter.Declared inferred() {
			var declared = piece().declared();
			return !piece().broken() && declared.size() == 1 && declared.get(0).varAt() >= 0 ? declared.get(0) : null;
		}
	}

	/**
	 * The joined file and the way back to the note. The last of `blockStarts` is where the current
	 * block starts in `note`, so what maps to an offset before it belongs to another block. `earlierBroken` says that an earlier block has
	 * code javac cannot read, which was left out. `unresolvedVars` holds the note offsets of each
	 * `var` whose type could not be found. `silenced` is the file to read for errors when some `var`
	 * has a type that lacks members of the real one, or null.
	 */
	record Joined(String note, List<Integer> blockStarts, String source, boolean earlierBroken,
			List<Integer> unresolvedVars, List<Span> spans, List<Placed> pieces, Joined silenced) {
		int currentStart() {
			return blockStarts.get(blockStarts.size() - 1);
		}

		/** In this one javac says nothing about a `var` whose written type would give false errors. */
		Joined forErrors() {
			return silenced == null ? this : silenced;
		}

		/** The note offset for an offset in `source`, or -1 for what is not from the note. */
		int toSource(int offset) {
			for (Span span : spans) {
				if (offset >= span.at() && offset < span.at() + span.length()) {
					return span.copied() ? span.source() + offset - span.at() : span.source();
				}
			}
			return -1;
		}

		/**
		 * The offset in `source` for a note offset, or -1 when that place was left out. White space of
		 * the current block that no piece holds, such as a blank line, gets a place next to the code.
		 */
		int toJoined(int offset) {
			int copied = copied(offset);
			return copied >= 0 || offset < currentStart() || !isBlank(offset) ? copied : besideCode(offset);
		}

		private int copied(int offset) {
			int end = -1;
			for (Span span : spans) {
				// An earlier block may end where the current one starts.
				if (!span.copied() || offset >= currentStart() && span.source() < currentStart()) continue;
				int within = offset - span.source();
				if (within >= 0 && within < span.length()) return span.at() + within;
				if (within == span.length()) end = span.at() + within;
			}
			return end;
		}

		/** Whether the current block has code outside a type: statements, variables or methods. */
		boolean currentIsLoose() {
			return pieces.stream().filter(Placed::current).anyMatch(placed -> isLoose(placed.piece()));
		}

		/** The note offset of the current block's first import, or -1. */
		int firstImport() {
			return pieces.stream()
					.filter(placed -> placed.current() && placed.piece().kind() == Splitter.Kind.IMPORT)
					.mapToInt(Placed::at)
					.findFirst()
					.orElse(-1);
		}

		private boolean isBlank(int offset) {
			return offset == note.length() || offset < note.length() && Character.isWhitespace(note.charAt(offset));
		}

		/** The code later on the same line, else the end of the code before, else the code after. */
		private int besideCode(int offset) {
			int next = offset;
			while (next < note.length() && isBlank(next) && note.charAt(next) != '\n') next++;
			if (next < note.length() && !isBlank(next) && copied(next) >= 0) return copied(next);
			int before = offset - 1;
			while (before >= currentStart() && isBlank(before)) before--;
			if (before >= currentStart()) return copied(before) < 0 ? -1 : copied(before) + 1;
			while (next < note.length() && isBlank(next)) next++;
			// An empty block gets the place where the hidden class closes.
			return next < note.length() ? copied(next) : source.length() - "}\n".length();
		}

		/** The piece at a note offset, or null. */
		Splitter.Piece pieceAt(int offset) {
			var placed = placedAt(offset);
			return placed == null ? null : placed.piece();
		}

		/** Whether two note offsets are in one piece. */
		boolean samePiece(int one, int other) {
			return placedAt(one) == placedAt(other);
		}

		private Placed placedAt(int offset) {
			Placed found = null;
			for (Placed placed : pieces) {
				if (offset >= placed.at() && offset <= placed.end()) found = placed;
			}
			return found;
		}

		/** Whether this offset of `source` was copied from the note, and not added here. */
		boolean isCopied(int offset) {
			return spans.stream()
					.anyMatch(span -> span.copied() && offset >= span.at() && offset < span.at() + span.length());
		}

		/**
		 * Where the current block is cut to read it as the Run session does, piece by piece. A
		 * statement or a variable sees only what is declared by then, and a name may be declared
		 * anew. Each offset is where a piece starts that must not be seen by those before it. A block
		 * with a package line is read as one file, so it is never cut.
		 */
		List<Integer> cuts() {
			var cuts = new ArrayList<Integer>();
			if (Splitter.hasPackage(note.substring(currentStart()))) return cuts;
			var part = new ArrayList<Splitter.Piece>();
			for (Placed placed : pieces) {
				if (!placed.current()) continue;
				if (part.stream().anyMatch(earlier -> mustNotSee(earlier, placed.piece()))) {
					cuts.add(placed.at());
					part.clear();
				}
				part.add(placed.piece());
			}
			return cuts;
		}

		/** The names the current block declares from a note offset on. */
		Set<String> namesFrom(int offset) {
			return pieces.stream()
					.filter(placed -> placed.current() && placed.at() >= offset)
					.flatMap(placed -> placed.piece().declared().stream())
					.map(Splitter.Declared::name)
					.collect(Collectors.toSet());
		}

		/**
		 * Whether the piece at a note offset runs when it is reached. What is inside a method or a type
		 * may use what is declared later.
		 */
		boolean runsAtOnce(int offset) {
			var piece = pieceAt(offset);
			return piece != null && runsAtOnce(piece);
		}

		private static boolean runsAtOnce(Splitter.Piece piece) {
			return piece.kind() == Splitter.Kind.STATEMENT
					|| piece.declared().stream().anyMatch(declared -> declared.member() == Splitter.Member.VARIABLE);
		}

		private static boolean mustNotSee(Splitter.Piece earlier, Splitter.Piece later) {
			return later.declared().stream().anyMatch(name -> earlier.declared().stream().anyMatch(name::sameAs)
					|| runsAtOnce(earlier) && Splitter.hasWord(earlier.text(), name.name()));
		}
	}

	/** `blockStarts` are offsets in the note, in order. */
	static Joined join(String note, List<Integer> blockStarts) {
		var placed = new ArrayList<Placed>();
		boolean earlierBroken = collect(note, blockStarts, placed);
		var types = new HashMap<Integer, String>();
		var unresolved = new ArrayList<Integer>();
		var narrowed = new HashSet<Integer>();
		// A `var` gets its type before a later piece takes a name its value uses.
		for (int index = 1; index < placed.size(); index++) {
			var before = placed.subList(0, index);
			if (takesNameInUse(placed.get(index), before)) {
				type(note, blockStarts, replace(before), types, earlierBroken, unresolved, narrowed);
			}
		}
		var items = replace(placed);
		type(note, blockStarts, items, types, earlierBroken, unresolved, narrowed);
		Joined silenced = null;
		if (!narrowed.isEmpty()) {
			var unsaid = new HashMap<>(types);
			narrowed.forEach(at -> unsaid.put(at, UNKNOWN));
			silenced = emit(note, blockStarts, items, unsaid, false, earlierBroken, unresolved, null);
		}
		return emit(note, blockStarts, items, types, false, earlierBroken, unresolved, silenced);
	}

	/** Adds the type of each `var` among the items that has none yet. */
	private static void type(String note, List<Integer> blockStarts, List<Item> items, Map<Integer, String> types,
			boolean earlierBroken, List<Integer> unresolved, Set<Integer> narrowed) {
		if (items.stream().anyMatch(item -> item.inferred() != null && !types.containsKey(item.varAt()))) {
			var draft = emit(note, blockStarts, items, types, true, earlierBroken, unresolved, null);
			infer(draft, items, types, unresolved, narrowed);
		}
	}

	/** Whether the piece declares anew a name that the value of an earlier `var` uses. */
	private static boolean takesNameInUse(Placed later, List<Placed> earlier) {
		return later.piece().declared().stream()
				.filter(one -> earlier.stream().anyMatch(placed -> placed.piece().declared().stream().anyMatch(one::sameAs)))
				.anyMatch(one -> earlier.stream().anyMatch(placed -> valueUses(placed.piece(), one.name())));
	}

	private static boolean valueUses(Splitter.Piece piece, String name) {
		return piece.declared().stream().anyMatch(declared -> declared.varAt() >= 0
				&& Splitter.hasWord(piece.text().substring(declared.nameAt() + declared.name().length()), name));
	}

	/** Reads the joined file as far as it goes, with everything javac says about it. */
	static Splitter.Reading analyze(Joined joined) {
		var reading = Splitter.read(joined.source());
		try {
			reading.task().analyze();
		} catch (java.io.IOException | RuntimeException | AssertionError failure) {
			// javac can fail on half typed code. What it found before that still counts.
			System.err.println("Java analysis stopped early: " + failure);
		}
		var problems = reading.problems().stream().filter(problem -> !thrownByValue(reading, problem)).toList();
		return new Splitter.Reading(reading.task(), reading.unit(), reading.trees(), problems,
				reading.syntaxProblems());
	}

	/**
	 * Whether this is a checked exception from the value of a variable, which JShell allows. A body
	 * of a lambda or of a class in that value may not throw one.
	 */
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

	/** The fields of the hidden class, which are the note's variables. */
	static List<VariableTree> fields(Splitter.Reading reading) {
		return reading.unit().getTypeDecls().stream()
				.filter(type -> type instanceof ClassTree hidden && hidden.getSimpleName().contentEquals(CLASS))
				.flatMap(type -> ((ClassTree) type).getMembers().stream())
				.filter(member -> member instanceof VariableTree)
				.map(member -> (VariableTree) member)
				.toList();
	}

	/** Whether the tree, or anything inside it, passes the test. */
	static boolean holds(ExpressionTree root, Predicate<Tree> test) {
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

	/** A compiler message without the helper's own names, or null when it is about one of them. */
	static String clean(String message) {
		if (message.contains(UNKNOWN)) return null;
		var lines = message.lines()
				.filter(line -> !OWN_LOCATION.matcher(line).matches())
				.map(line -> IN_OWN_PLACE.matcher(line.replace(CLASS + ".", "")).replaceAll(""))
				.toList();
		return String.join("\n", lines);
	}

	// ---- which pieces count ----

	private static boolean collect(String note, List<Integer> starts, List<Placed> placed) {
		int last = starts.size() - 1;
		boolean alone = Splitter.hasPackage(note.substring(starts.get(last)));
		boolean broken = false;
		for (int index = alone ? last : 0; index <= last; index++) {
			boolean current = index == last;
			String block = note.substring(starts.get(index), current ? note.length() : starts.get(index + 1));
			if (!current && Splitter.hasPackage(block)) continue;
			for (var piece : Splitter.split(block)) {
				if (!current) {
					broken |= piece.broken();
					if (piece.broken() || piece.kind() == Splitter.Kind.STATEMENT) continue;
				}
				placed.add(new Placed(piece, starts.get(index) + piece.start(), current));
			}
		}
		return broken;
	}

	/** Goes backwards, so the last declaration of a name wins. The current block keeps all it has. */
	private static List<Item> replace(List<Placed> placed) {
		var taken = new ArrayList<Splitter.Declared>();
		var items = new ArrayList<Item>();
		for (int index = placed.size() - 1; index >= 0; index--) {
			var next = placed.get(index);
			var declared = next.piece().declared();
			var replaced = new LinkedHashSet<Splitter.Declared>();
			if (!next.current()) {
				declared.stream().filter(one -> taken.stream().anyMatch(one::sameAs)).forEach(replaced::add);
				if (!declared.isEmpty() && replaced.size() == declared.size()) continue;
			}
			taken.addAll(declared);
			items.add(0, new Item(next, replaced));
		}
		return items;
	}

	// ---- writing the file ----

	private static final class Writer {
		final StringBuilder source = new StringBuilder();
		final List<Span> spans = new ArrayList<>();

		void add(String text, int standsFor) {
			spans.add(new Span(source.length(), text.length(), standsFor, false));
			source.append(text);
		}

		void copy(Placed placed, int from, int to) {
			if (to <= from) return;
			spans.add(new Span(source.length(), to - from, placed.at() + from, true));
			source.append(placed.piece().text(), from, to);
		}

		/** The Run session accepts a last piece without one. */
		void semicolon(Item item) {
			// On its own line, so a comment at the end of the piece cannot swallow it.
			if (item.piece().missingSemicolon()) add("\n;", item.placed().end());
		}
	}

	/** With `inferring`, each `var` is a local of one method, in order, so javac finds its type. */
	private static Joined emit(String note, List<Integer> blockStarts, List<Item> items, Map<Integer, String> types,
			boolean inferring, boolean earlierBroken, List<Integer> unresolved, Joined silenced) {
		var out = new Writer();
		// A block with a package line runs as a file of its own, which imports none of these.
		if (!Splitter.hasPackage(note.substring(blockStarts.get(blockStarts.size() - 1)))) {
			SESSION_IMPORTS.forEach(name -> out.add("import " + name + ".*;\n", -1));
		}
		for (Item item : of(items, Splitter.Kind.IMPORT)) {
			out.copy(item.placed(), 0, item.piece().text().length());
			out.semicolon(item);
			out.add("\n", item.placed().end());
		}
		out.add("class " + CLASS + " {\n", -1);
		var whole = items.stream().filter(item -> !item.piece().broken()).toList();
		for (Item item : of(whole, Splitter.Kind.DECLARATION)) {
			if (!inferring || item.inferred() == null) member(out, item, types);
		}
		if (inferring) {
			out.add("static void $vars() throws Throwable {\n", -1);
			for (Item item : of(whole, Splitter.Kind.DECLARATION)) {
				if (item.inferred() == null) continue;
				int from = item.inferred().varAt();
				String known = types.get(item.varAt());
				if (known != null) {
					out.add(known, item.varAt());
					from += "var".length();
				}
				out.copy(item.placed(), from, item.piece().text().length());
				out.semicolon(item);
				out.add("\n", item.placed().end());
			}
			out.add("}\n", -1);
		}
		int number = 0;
		for (Item item : of(whole, Splitter.Kind.STATEMENT)) {
			if (!inferring) method(out, item, number++);
		}
		// Unfinished code goes last, where it cannot swallow what is whole.
		for (Item item : items) {
			if (!item.piece().broken() || item.piece().kind() == Splitter.Kind.IMPORT) continue;
			if (item.piece().kind() == Splitter.Kind.DECLARATION) member(out, item, types);
			else method(out, item, number++);
		}
		// javac reports code that stops early at the end of the file, which is the end of the note.
		out.add("}\n", note.length());
		return new Joined(note, List.copyOf(blockStarts), out.source.toString(), earlierBroken,
				List.copyOf(unresolved), List.copyOf(out.spans), items.stream().map(Item::placed).toList(),
				silenced);
	}

	private static List<Item> of(List<Item> items, Splitter.Kind kind) {
		return items.stream().filter(item -> item.piece().kind() == kind).toList();
	}

	private static boolean isLoose(Splitter.Piece piece) {
		return piece.kind() == Splitter.Kind.STATEMENT || piece.declared().stream().anyMatch(declared ->
				declared.member() == Splitter.Member.VARIABLE || declared.member() == Splitter.Member.METHOD);
	}

	/** Puts a statement into a method of its own, so it does not see the locals of another. */
	private static void method(Writer out, Item item, int number) {
		// JShell runs a statement where `return value` is allowed. Unfinished code is put as it is, so
		// javac says what it misses.
		boolean whole = !item.piece().broken();
		out.add("static " + (whole ? "Object" : "void") + " $s" + number + "() throws Throwable {\n", item.placed().at());
		if (whole) out.add("if (true) {\n", item.placed().at());
		// javac looks inside an expression only when something takes its value.
		if (item.piece().bare()) out.add("Object $value = ", item.placed().at());
		out.copy(item.placed(), 0, item.piece().text().length());
		out.semicolon(item);
		// The `if` keeps what follows reachable when the statement always returns or throws.
		if (whole) out.add("\n}\nreturn null;", item.placed().end());
		out.add("\n}\n", item.placed().end());
	}

	private record Edit(int at, int length, String text) {}

	/** Copies a declaration, adding `static`, the type of a `var` and new names for replaced variables. */
	private static void member(Writer out, Item item, Map<Integer, String> types) {
		var edits = new ArrayList<Edit>();
		int renamed = 0;
		int lastStatic = -1;
		for (var declared : item.piece().declared()) {
			// Variables declared together start at the same place and share one `static`.
			if (declared.staticAt() >= 0 && declared.staticAt() != lastStatic) {
				edits.add(new Edit(declared.staticAt(), 0, "static "));
				lastStatic = declared.staticAt();
			}
			String type = declared.varAt() < 0 ? null : types.get(item.placed().at() + declared.varAt());
			if (type != null) edits.add(new Edit(declared.varAt(), "var".length(), type));
			if (item.replaced().contains(declared) && declared.nameAt() >= 0) {
				String name = "$r" + item.placed().at() + "_" + renamed++;
				edits.add(new Edit(declared.nameAt(), declared.name().length(), name));
			}
		}
		edits.sort(Comparator.comparingInt(Edit::at).thenComparingInt(Edit::length));
		int from = 0;
		for (Edit edit : edits) {
			out.copy(item.placed(), from, edit.at());
			out.add(edit.text(), item.placed().at() + edit.at());
			from = edit.at() + edit.length();
		}
		out.copy(item.placed(), from, item.piece().text().length());
		out.semicolon(item);
		out.add("\n", item.placed().end());
	}

	// ---- var ----

	private static void infer(Joined draft, List<Item> items, Map<Integer, String> types, List<Integer> unresolved,
			Set<Integer> narrowed) {
		var reading = analyze(draft);
		var elements = reading.task().getElements();
		var positions = reading.trees().getSourcePositions();
		// Broken code can give javac more than the one class, or none.
		for (var type : reading.unit().getTypeDecls()) {
			if (!(type instanceof ClassTree classTree)) continue;
			for (var member : classTree.getMembers()) {
				if (!(member instanceof MethodTree method) || !method.getName().contentEquals("$vars")) continue;
				var body = TreePath.getPath(reading.unit(), method.getBody());
				for (var statement : method.getBody().getStatements()) {
					if (!(statement instanceof VariableTree variable)) continue;
					int at = draft.toSource((int) positions.getStartPosition(reading.unit(), variable));
					var element = reading.trees().getElement(new TreePath(body, variable));
					if (element == null) continue;
					String written = write(element.asType(), 0);
					if (losesMembers(element.asType(), elements, 0)) {
						narrowed.add(at);
						// One that cannot be written at all is not an error of the note.
						if (written == null) written = UNKNOWN;
					}
					if (written != null) types.putIfAbsent(at, written);
				}
			}
		}
		for (Item item : items) {
			if (item.inferred() == null) continue;
			int at = item.varAt();
			if (types.putIfAbsent(at, UNKNOWN) == null) unresolved.add(at);
		}
	}

	/**
	 * Whether the written type lacks members the real one has: a mix of types is written as one of
	 * them, an anonymous class as what it implements and a very deep type only in part.
	 */
	private static boolean losesMembers(TypeMirror type, Elements elements, int depth) {
		if (depth > 5 || type instanceof IntersectionType) return true;
		if (type instanceof ArrayType array) return losesMembers(array.getComponentType(), elements, depth + 1);
		if (type instanceof TypeVariable captured) {
			return losesMembers(captured.getUpperBound(), elements, depth + 1);
		}
		if (type instanceof WildcardType wildcard) {
			var bound = wildcard.getExtendsBound();
			return bound != null && losesMembers(bound, elements, depth + 1);
		}
		if (!(type instanceof DeclaredType declared)) return false;
		var element = (TypeElement) declared.asElement();
		if (element.getNestingKind() == NestingKind.ANONYMOUS) return addsMembers(element, elements);
		return element.getNestingKind() == NestingKind.LOCAL || declared.getTypeArguments().stream()
				.anyMatch(argument -> losesMembers(argument, elements, depth + 1));
	}

	/** Whether an anonymous class has members beyond those of what it extends or implements. */
	private static boolean addsMembers(TypeElement anonymous, Elements elements) {
		var interfaces = anonymous.getInterfaces();
		var base = (DeclaredType) (interfaces.isEmpty() ? anonymous.getSuperclass() : interfaces.get(0));
		var inherited = ElementFilter.methodsIn(elements.getAllMembers((TypeElement) base.asElement()));
		return anonymous.getEnclosedElements().stream().anyMatch(member -> switch (member.getKind()) {
			case CONSTRUCTOR, STATIC_INIT, INSTANCE_INIT -> false;
			case METHOD -> inherited.stream()
					.noneMatch(one -> elements.overrides((ExecutableElement) member, one, anonymous));
			default -> true;
		});
	}

	/** The type as source code, or null when Java has no way to write it. */
	private static String write(TypeMirror type, int depth) {
		if (depth > 5) return null;
		if (type.getKind().isPrimitive()) return type.getKind().name().toLowerCase(Locale.ROOT);
		if (type instanceof ArrayType array) {
			String component = write(array.getComponentType(), depth + 1);
			return component == null ? null : component + "[]";
		}
		if (type instanceof IntersectionType both) return write(both.getBounds().get(0), depth + 1);
		if (type instanceof TypeVariable captured) return write(captured.getUpperBound(), depth + 1);
		if (type.getKind() != TypeKind.DECLARED) return null;
		var declared = (DeclaredType) type;
		var element = (TypeElement) declared.asElement();
		// An anonymous class has no name. Its interface or superclass is the nearest there is.
		if (element.getNestingKind() == NestingKind.ANONYMOUS) {
			var interfaces = element.getInterfaces();
			return write(interfaces.isEmpty() ? element.getSuperclass() : interfaces.get(0), depth + 1);
		}
		if (element.getNestingKind() == NestingKind.LOCAL) return null;
		String name = element.getQualifiedName().toString();
		if (declared.getEnclosingType() instanceof DeclaredType outer && !outer.getTypeArguments().isEmpty()) {
			name = write(outer, depth + 1) + "." + element.getSimpleName();
		}
		if (declared.getTypeArguments().isEmpty()) return name;
		var arguments = declared.getTypeArguments().stream().map(argument -> argument(argument, depth + 1)).toList();
		return name + "<" + String.join(",", arguments) + ">";
	}

	private static String argument(TypeMirror type, int depth) {
		if (type instanceof WildcardType wildcard) {
			if (wildcard.getExtendsBound() != null) return bounded("extends", wildcard.getExtendsBound(), depth);
			if (wildcard.getSuperBound() != null) return bounded("super", wildcard.getSuperBound(), depth);
			return "?";
		}
		if (type instanceof TypeVariable captured) return bounded("extends", captured.getUpperBound(), depth);
		if (type instanceof IntersectionType both) return bounded("extends", both.getBounds().get(0), depth);
		String written = write(type, depth);
		return written == null ? "?" : written;
	}

	private static String bounded(String word, TypeMirror bound, int depth) {
		String written = write(bound, depth + 1);
		return written == null || written.equals("java.lang.Object") && word.equals("extends")
				? "?"
				: "? " + word + " " + written;
	}
}
