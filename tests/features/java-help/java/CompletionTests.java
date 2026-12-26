import java.util.ArrayList;
import java.util.List;

public class CompletionTests {
	static final String DOG = "class Dog {\n  String name = \"Rex\";\n  void bark(int loud) {}\n}";

	/** Completes at the `|` of the last block. */
	static Completion.Found at(String... blocks) {
		var clean = blocks.clone();
		int cursor = clean[clean.length - 1].indexOf('|');
		clean[clean.length - 1] = clean[clean.length - 1].replace("|", "");
		var note = Note.of(clean);
		return Completion.find(note.text(), note.starts(), note.starts().get(clean.length - 1) + cursor);
	}

	static List<String> names(String... blocks) {
		return at(blocks).items().stream().map(Completion.Item::label).toList();
	}

	static Completion.Item item(String label, String... blocks) {
		return at(blocks).items().stream().filter(one -> one.label().equals(label)).findFirst()
				.orElseThrow(() -> new AssertionError(label + " is not offered in " + names(blocks)));
	}

	/** Every wanted name is offered and no unwanted one is. */
	static void offers(String name, List<String> wanted, List<String> unwanted, String... blocks) {
		Check.that(name, () -> {
			var found = names(blocks);
			var missing = new ArrayList<>(wanted);
			missing.removeAll(found);
			var extra = new ArrayList<>(unwanted);
			extra.retainAll(found);
			Check.equal("missing [] extra []", "missing " + missing + " extra " + extra);
		});
	}

	static void exactly(String name, List<String> wanted, String... blocks) {
		Check.that(name, () -> Check.equal(wanted, names(blocks)));
	}

	static void detail(String name, String expected, String label, String... blocks) {
		Check.that(name, () -> Check.equal(expected, item(label, blocks).detail()));
	}

	/** The imported type and the note line its import goes before. */
	static void imports(String name, String type, int line, String label, String... blocks) {
		Check.that(name, () -> {
			var found = at(blocks);
			Check.equal(type, item(label, blocks).imported());
			Check.equal(line, found.importLine());
		});
	}

	static void noImport(String name, String label, String... blocks) {
		Check.that(name, () -> Check.equal(null, item(label, blocks).imported()));
	}

	public static void main(String[] args) {
		String list = "import java.util.*;\nList<String> xs = new ArrayList<>();\n";

		offers("lists the members of a JDK type after a dot", List.of("add", "size", "stream"), List.of("of"),
				list + "xs.|");
		detail("writes a signature with the type arguments of the variable", "boolean add(String) (+1)", "add",
				list + "xs.|");
		offers("lists the members of a text, and none that are private", List.of("substring", "length"),
				List.of("value", "hash", "coder"), "String s = \"a\";\ns.|");
		exactly("narrows the members by what is typed, in any case", List.of("toUpperCase"), "\"a\".toupp|");
		exactly("narrows when the cursor is inside the name", List.of("toUpperCase"), "\"a\".toUp|perCase();");
		Check.that("lists a class of an earlier block, its own members first", () -> {
			var found = names(DOG, "Dog d = new Dog();\nd.|\nIO.println(d.name);");
			Check.equal(List.of("bark", "name"), found.subList(0, 2));
		});
		Check.that("puts its own members before those of every object", () -> {
			var found = names(DOG, "new Dog().|");
			Check.equal(List.of("bark", "name", "equals"), found.subList(0, 3));
		});
		detail("writes parameter names of the person's own methods", "void bark(int loud)", "bark", DOG,
				"new Dog().|");
		offers("follows a chain of var", List.of("bark"), List.of(), DOG,
				"var d = new Dog();\nvar e = d;\ne.|");
		offers("knows the type of a lambda parameter", List.of("toUpperCase"), List.of(),
				list + "xs.stream().map(x -> x.|)");
		offers("completes inside a call that is not closed", List.of("max"), List.of("min"),
				"void foo(int n) {}\nfoo(Math.ma|");
		offers("completes inside a method that is not closed", List.of("toUpperCase"), List.of(),
				"class A {\n  void f(String s) {\n    s.|");
		offers("lists the static members after a type name", List.of("max", "PI"), List.of("wait", "hashCode"),
				"Math.|");
		offers("lists the constants of an enum", List.of("RED", "values"), List.of("ordinal"),
				"enum Color { RED }", "Color.|");
		offers("lists length and the object methods of an array", List.of("length", "hashCode"), List.of(),
				"int[] a = {1};\na.|");
		offers("lists what a method returns", List.of("toUpperCase"), List.of(), list + "xs.get(0).|");
		exactly("lists nothing after a dot on a number", List.of(), "int n = 1;\nn.|");
		exactly("lists nothing after a name that is not known", List.of(), "nothing.|");

		offers("offers a variable of an earlier block by its first letters", List.of("counter"), List.of(),
				"int counter = 0;", "cou|");
		offers("offers a local of the loop around the cursor", List.of("index"), List.of(),
				"for (int index = 0; index < 1; index++) {\n  ind|\n}");
		offers("offers the parameters of the method around the cursor", List.of("amount"), List.of(),
				"class A {\n  void f(int amount) {\n    amo|\n  }\n}");
		detail("offers a method of an earlier block with its signature", "int twice(int n)", "twice",
				"int twice(int n) { return n * 2; }", "tw|");
		offers("offers a class of an earlier block", List.of("Dog"), List.of(), DOG, "Do|");
		offers("hides the helper's own names", List.of(), List.of("$Tinker", "$s0"), "int a = 1;\n$|");

		imports("adds an import for a class that needs one", "java.time.LocalDate", 0, "LocalDate",
				"class A {\n  LocalDat|\n}");
		imports("adds one in loose code too", "java.time.LocalDate", 0, "LocalDate", "LocalDat|");
		imports("puts the import at the top of the current block", "java.time.LocalDate", 1, "LocalDate",
				"int earlier = 1;", "class A {\n  LocalDat|\n}");
		imports("puts the import before the imports that are there", "java.time.LocalDate", 1, "LocalDate",
				"// a list\nimport java.io.File;\nclass A {\n  LocalDat|\n}");
		imports("puts the import after a package line", "java.util.ArrayList", 1, "ArrayList",
				"package demo;\nclass A {\n  ArrayL|\n}");
		noImport("adds no import for what the session imports by itself", "ArrayList", "ArrayL|");
		noImport("adds none of those in a class either", "ArrayList", "class A {\n  ArrayL|\n}");
		noImport("adds no import for a class that is imported", "ArrayList",
				"import java.util.ArrayList;\nclass A {\n  ArrayL|\n}");
		noImport("adds no import under a star import", "ArrayList", "import java.util.*;\nclass A {\n  ArrayL|\n}");
		noImport("adds no import under an import in an earlier block", "ArrayList", "import java.util.ArrayList;",
				"class A {\n  ArrayL|\n}");
		noImport("adds no import for java.lang", "String", "class A {\n  Strin|\n}");
		Check.that("offers only the person's class when a JDK class has its name", () -> {
			var found = at("class ArrayList {}", "class A {\n  ArrayLis|\n}").items();
			Check.equal(1, found.size());
			Check.equal(null, found.get(0).imported());
		});
		offers("lists the classes of a package in an import line", List.of("ArrayList", "Arrays"), List.of(),
				"import java.util.Arr|");
		noImport("adds no import inside an import line", "Arrays", "import java.util.Arr|;\nclass A {}");

		offers("offers names after a comment that ends in a dot", List.of("counter"), List.of(),
				"int counter = 0;\n// Count it.\ncou|");
		offers("completes a member before a line comment", List.of("toUpperCase"), List.of(),
				"String s = \"a\";\ns.| // shout\nIO.println(s);");
		offers("completes a member before a block comment", List.of("toUpperCase"), List.of(),
				"String s = \"a\";\ns.| /* shout */\nfoo();");

		exactly("lists no names after the point of a number", List.of(), "int x = 0;\nx = 3.|");
		exactly("lists nothing inside a string", List.of(), "String s = \"Math.|\";");
		exactly("lists nothing inside a comment", List.of(), "int a = 1; // Mat|");
		exactly("lists nothing for a name that is being declared", List.of(), "int cou|");
		offers("completes after a broken earlier block", List.of("toUpperCase"), List.of(), "class Broken {",
				"\"a\".|");
	}
}
