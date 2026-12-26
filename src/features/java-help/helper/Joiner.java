import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * Makes one Java file of a note's blocks, for the compiler to read. The last block is the one being
 * edited. Earlier blocks give only their imports and declarations, and a later name replaces an
 * earlier one. Imports go on top, declarations become members of a hidden class and statements go
 * into its hidden methods. Nothing here runs any code.
 */
final class Joiner {
	private static final String CLASS = "$Tinker";
	private static final Pattern OWN_LOCATION = Pattern.compile("\\s*location:\\s+class \\$Tinker");
	private static final Pattern IN_OWN_PLACE = Pattern.compile(" in (class \\$Tinker|method \\$\\w+\\(\\))(?![\\w.])");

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
	}

	/**
	 * The joined file and the way back to the note. `earlierBroken` says that an earlier block has
	 * code javac cannot read, which was left out.
	 */
	record Joined(String source, boolean earlierBroken, List<Span> spans, List<Placed> pieces) {
		/** The note offset for an offset in `source`, or -1 for what is not from the note. */
		int toSource(int offset) {
			for (Span span : spans) {
				if (offset >= span.at() && offset < span.at() + span.length()) {
					return span.copied() ? span.source() + offset - span.at() : span.source();
				}
			}
			return -1;
		}

		/** The offset in `source` for a note offset, or -1 when that place was left out. */
		int toJoined(int offset) {
			int end = -1;
			for (Span span : spans) {
				if (!span.copied()) continue;
				int within = offset - span.source();
				if (within >= 0 && within < span.length()) return span.at() + within;
				if (within == span.length()) end = span.at() + within;
			}
			return end;
		}

		/** The piece at a note offset, or null. */
		Splitter.Piece pieceAt(int offset) {
			Splitter.Piece found = null;
			for (Placed placed : pieces) {
				if (offset >= placed.at() && offset <= placed.end()) found = placed.piece();
			}
			return found;
		}
	}

	/** `blockStarts` are offsets in the note, in order. */
	static Joined join(String note, List<Integer> blockStarts) {
		var placed = new ArrayList<Placed>();
		boolean earlierBroken = collect(note, blockStarts, placed);
		return emit(replace(placed), earlierBroken, note.length());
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
		return reading;
	}

	/** A compiler message without the helper's own names. */
	static String clean(String message) {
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
		var taken = new HashSet<String>();
		var items = new ArrayList<Item>();
		for (int index = placed.size() - 1; index >= 0; index--) {
			var next = placed.get(index);
			var declared = next.piece().declared();
			var replaced = new LinkedHashSet<Splitter.Declared>();
			if (!next.current()) {
				declared.stream().filter(one -> taken.contains(one.key())).forEach(replaced::add);
				if (!declared.isEmpty() && replaced.size() == declared.size()) continue;
			}
			declared.forEach(one -> taken.add(one.key()));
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

		void semicolon(Item item, boolean wanted) {
			// On its own line, so a comment at the end of the piece cannot swallow it.
			if (wanted && item.piece().missingSemicolon()) add("\n;", item.placed().end());
		}
	}

	private static Joined emit(List<Item> items, boolean earlierBroken, int noteLength) {
		var out = new Writer();
		if (items.stream().anyMatch(Joiner::needsBaseModule)) out.add("import module java.base;\n", -1);
		for (Item item : of(items, Splitter.Kind.IMPORT)) {
			out.copy(item.placed(), 0, item.piece().text().length());
			out.semicolon(item, !item.placed().current());
			out.add("\n", item.placed().end());
		}
		out.add("class " + CLASS + " {\n", -1);
		var whole = items.stream().filter(item -> !item.piece().broken()).toList();
		for (Item item : of(whole, Splitter.Kind.DECLARATION)) member(out, item);
		int number = 0;
		for (Item item : of(whole, Splitter.Kind.STATEMENT)) method(out, item, number++);
		// Unfinished code goes last, where it cannot swallow what is whole.
		for (Item item : items) {
			if (!item.piece().broken() || item.piece().kind() == Splitter.Kind.IMPORT) continue;
			if (item.piece().kind() == Splitter.Kind.DECLARATION) member(out, item);
			else method(out, item, number++);
		}
		// javac reports code that stops early at the end of the file, which is the end of the note.
		out.add("}\n", noteLength);
		return new Joined(out.source.toString(), earlierBroken, List.copyOf(out.spans),
				items.stream().map(Item::placed).toList());
	}

	private static List<Item> of(List<Item> items, Splitter.Kind kind) {
		return items.stream().filter(item -> item.piece().kind() == kind).toList();
	}

	/** Loose code gets all of java.base, like a compact source file. A block of types alone does not. */
	private static boolean needsBaseModule(Item item) {
		boolean loose = item.piece().declared().stream().anyMatch(declared ->
				declared.member() == Splitter.Member.VARIABLE || declared.member() == Splitter.Member.METHOD);
		return loose || item.placed().current() && item.piece().kind() == Splitter.Kind.STATEMENT;
	}

	/** Puts a statement into a method of its own, so it does not see the locals of another. */
	private static void method(Writer out, Item item, int number) {
		out.add("static void $s" + number + "() throws Throwable {\n", item.placed().at());
		// javac looks inside an expression only when something takes its value.
		if (item.piece().bare()) out.add("Object $value = ", item.placed().at());
		out.copy(item.placed(), 0, item.piece().text().length());
		out.semicolon(item, true);
		out.add("\n}\n", item.placed().end());
	}

	private record Edit(int at, int length, String text) {}

	/** Copies a declaration, adding `static` and new names for replaced variables. */
	private static void member(Writer out, Item item) {
		var edits = new ArrayList<Edit>();
		int renamed = 0;
		int lastStatic = -1;
		for (var declared : item.piece().declared()) {
			// Variables declared together start at the same place and share one `static`.
			if (declared.staticAt() >= 0 && declared.staticAt() != lastStatic) {
				edits.add(new Edit(declared.staticAt(), 0, "static "));
				lastStatic = declared.staticAt();
			}
			if (item.replaced().contains(declared) && declared.nameAt() >= 0) {
				String name = "$r" + item.placed().at() + "_" + renamed++;
				edits.add(new Edit(declared.nameAt(), declared.key().length() - "variable ".length(), name));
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
		out.semicolon(item, !item.placed().current());
		out.add("\n", item.placed().end());
	}
}
