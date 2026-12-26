import java.nio.file.Path;

public class HoverTests {
	static final String DOG = "/** A dog that barks. */\nclass Dog {\n  String name = \"Rex\";\n"
			+ "  /** Barks this often. */\n  void bark(int loud) {}\n}";
	static final Docs JDK = Docs.ofThisJava();
	static final Docs NO_SOURCES = new Docs(Path.of("no-such-folder", "src.zip"));

	/** What hovering at the `|` of the last block shows, or null. */
	static Hover.Found at(Docs docs, String... blocks) {
		var clean = blocks.clone();
		int cursor = clean[clean.length - 1].indexOf('|');
		clean[clean.length - 1] = clean[clean.length - 1].replace("|", "");
		var note = Note.of(clean);
		return Hover.find(note.text(), note.starts(), note.starts().get(clean.length - 1) + cursor, docs);
	}

	static void signature(String name, String expected, String... blocks) {
		Check.that(name, () -> {
			var found = at(JDK, blocks);
			Check.equal(expected, found == null ? null : found.signature());
		});
	}

	static void doc(String name, String expected, String... blocks) {
		Check.that(name, () -> {
			var found = at(JDK, blocks);
			Check.equal(expected, found == null ? null : found.doc());
		});
	}

	static void begins(String name, String expected, String... blocks) {
		Check.that(name, () -> {
			var found = at(JDK, blocks);
			var text = found == null ? "" : found.doc();
			Check.equal(expected, text.substring(0, Math.min(expected.length(), text.length())));
		});
	}

	static void nothing(String name, String... blocks) {
		Check.that(name, () -> Check.equal(null, at(JDK, blocks)));
	}

	public static void main(String[] args) {
		String list = "import java.util.*;\nList<String> xs = new ArrayList<>();\n";
		String twice = "/** Doubles a number. */\nint twice(int n) { return n * 2; }";

		signature("writes the signature of a method of the JDK", "String substring(int beginIndex)",
				"\"abc\".sub|string(1);");
		begins("shows the description of a JDK method, from src.zip",
				"Returns a string that is a substring of this string.", "\"abc\".sub|string(1);");
		signature("fills in type arguments and takes parameter names from src.zip", "boolean add(String e)",
				list + "xs.ad|d(\"a\");");
		signature("writes what a method may throw", "String readString(Path path) throws IOException",
				"var p = java.nio.file.Path.of(\"a\");\njava.nio.file.Files.read|String(p);");
		signature("writes a class of the JDK with its package", "class java.util.ArrayList<E>",
				"java.util.Array|List<String> xs = null;");
		signature("writes the constructor that new calls", "ArrayList(int initialCapacity)",
				"new java.util.Array|List<String>(3);");

		signature("writes a method of an earlier block", "int twice(int n)", twice, "tw|ice(2);");
		doc("shows the person's own description", "Doubles a number.", twice, "tw|ice(2);");
		doc("shows the description on a declaration", "Doubles a number.",
				"/** Doubles a number. */\nint tw|ice(int n) { return n * 2; }");
		doc("shows a markdown comment as it is", "Doubles **a** number.",
				"/// Doubles **a** number.\nint tw|ice(int n) { return n * 2; }");
		doc("lists parameters, what comes back and what is thrown",
				"Halves a number.\n\nParameters:\n- n: the number\n\nReturns: half of it\n\n"
						+ "Throws:\n- IllegalStateException: never",
				"/**\n * Halves a number.\n *\n * @param n the number\n * @return half of it\n"
						+ " * @throws IllegalStateException never\n * @since 1\n */\nint ha|lf(int n) { return n / 2; }");
		doc("writes the tags and the HTML of a comment as plain text",
				"Use a < b with max, not x.\n\nSecond paragraph:\n- one\n- two\n\n  int a = 1;\n  a++;",
				"/**\n * Use {@code a < b} with {@link Math#max max}, not\n * {@literal x}.\n *\n"
						+ " * <p>Second <em>paragraph</em>:\n * <ul>\n * <li>one</li>\n * <li>two</li>\n * </ul>\n"
						+ " * <pre>\n *   int a = 1;\n *   a++;\n * </pre>\n */\nvoid sh|ow() {}");
		doc("writes a named character", "Twice π, and 2 > 1 © A.",
				"/** Twice &pi;, and 2 &gt; 1 &copy; &#65;. */\nvoid sh|ow() {}");
		doc("writes a power with a caret", "Up to 2^31 and 2^n.",
				"/** Up to 2<sup>31</sup> and {@code 2^n}. */\nvoid sh|ow() {}");
		doc("leaves out entries that only say to inherit", "Halves.",
				"/**\n * Halves.\n *\n * @param n {@inheritDoc}\n * @throws IllegalStateException {@inheritDoc}\n */\n"
						+ "void sh|ow(int n) {}");
		doc("takes all of an overridden comment when its own only says to inherit",
				"Says who this is.\n\nThrows:\n- IllegalStateException: never",
				"class A {\n  /**\n   * Says who this is.\n   * @throws IllegalStateException never\n   */\n"
						+ "  String who() { return \"a\"; }\n}",
				"class B extends A {\n  /**\n   * {@inheritDoc}\n   * @throws IllegalStateException {@inheritDoc}\n   */\n"
						+ "  @Override String who() { return \"b\"; }\n}",
				"new B().wh|o();");
		doc("takes the description of the method it overrides", "Says who this is.",
				"class A {\n  /** Says who this is. */\n  String who() { return \"a\"; }\n}",
				"class B extends A {\n  @Override String who() { return \"b\"; }\n}", "new B().wh|o();");

		signature("writes a variable of an earlier block with its type", "int counter", "int counter = 0;",
				"coun|ter++;");
		signature("writes the type found for a var", "Dog d", DOG, "var d = new Dog();\nd|.bark(1);");
		signature("writes a variable where it is declared", "int counter", "int coun|ter = 0;");
		signature("writes the type found for a var where it is declared", "String s", "var s| = \"a\";");
		signature("writes a parameter", "int amount", "class A {\n  void f(int amount) {\n    amo|unt++;\n  }\n}");
		signature("writes a field seen from outside", "String name", DOG, "new Dog().na|me.length();");
		signature("writes a class of an earlier block", "class Dog", DOG, "D|og d = null;");
		doc("shows the description of the person's own class", "A dog that barks.", DOG, "D|og d = null;");
		doc("shows the description of a method of that class", "Barks this often.", DOG, "new Dog().ba|rk(1);");
		signature("writes a name right after the cursor", "void bark(int loud)", DOG, "new Dog().|bark(1);");
		signature("writes a name right before the cursor", "void bark(int loud)", DOG, "new Dog().bark|(1);");

		nothing("shows nothing on a keyword", "re|turn;");
		nothing("shows nothing inside a string", "String s = \"Ma|th\";");
		nothing("shows nothing inside a comment", "int a = 1; // Ma|th");
		nothing("shows nothing on a name that is not known", "noth|ing.run();");
		nothing("shows nothing on white space", "int a = 1;\n |\n");
		nothing("shows nothing on a var whose type cannot be found", "var bro|ken = null;");

		Check.that("says where the word is", () -> {
			var found = at(JDK, "int counter = 0;", "coun|ter++;");
			Check.equal("17 24", found.from() + " " + found.to());
		});
		Check.that("says that descriptions need src.zip when the JDK has none", () -> {
			var found = at(NO_SOURCES, list + "xs.ad|d(\"a\");");
			Check.equal("boolean add(String)", found.signature());
			Check.equal("Full descriptions need a JDK with src.zip.", found.doc());
		});
		Check.that("shows the person's own description without src.zip", () ->
				Check.equal("Doubles a number.", at(NO_SOURCES, twice, "tw|ice(2);").doc()));
	}
}
