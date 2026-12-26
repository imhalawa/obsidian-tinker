import java.nio.file.Path;
import java.util.List;

public class SignatureTests {
	static final Docs JDK = Docs.ofThisJava();
	static final Docs NO_SOURCES = new Docs(Path.of("no-such-folder", "src.zip"));

	/** The signature help at the `|` of the last block, or null. */
	static Signatures.Found at(Docs docs, String... blocks) {
		var clean = blocks.clone();
		int cursor = clean[clean.length - 1].indexOf('|');
		clean[clean.length - 1] = clean[clean.length - 1].replace("|", "");
		var note = Note.of(clean);
		return Signatures.find(note.text(), note.starts(), note.starts().get(clean.length - 1) + cursor, docs);
	}

	/** The signature that is shown, with the parameter being written in brackets, or null. */
	static String marked(Signatures.Found found) {
		if (found == null) return null;
		var shown = found.signatures().get(found.active());
		if (found.parameter() >= shown.parameters().size()) return shown.label();
		var at = shown.parameters().get(found.parameter());
		return shown.label().substring(0, at.from()) + "[" + shown.label().substring(at.from(), at.to()) + "]"
				+ shown.label().substring(at.to());
	}

	static void shows(String name, String expected, String... blocks) {
		Check.that(name, () -> Check.equal(expected, marked(at(JDK, blocks))));
	}

	static void nothing(String name, String... blocks) {
		Check.that(name, () -> Check.equal(null, marked(at(JDK, blocks))));
	}

	static void doc(String name, String expected, String... blocks) {
		Check.that(name, () -> {
			var found = at(JDK, blocks);
			Check.equal(expected, found == null ? null : found.signatures().get(found.active()).doc());
		});
	}

	public static void main(String[] args) {
		String twice = "/** Doubles a number. More words. */\nint twice(int n) { return n * 2; }";
		String list = "import java.util.*;\nList<String> xs = new ArrayList<>();\n";

		shows("shows a method after its bracket is opened", "int twice([int n])", twice, "twice(|");
		shows("shows it between brackets that are closed", "int twice([int n])", twice, "twice(|);");
		shows("shows it while the argument is typed", "int twice([int n])", twice, "int x = twice(1|2);");
		shows("shows it when code follows the call", "int twice([int n])", twice, "twice(|\nint y = 2;");
		shows("knows a method declared later in the block", "void later([int a])",
				"later(|);\nvoid later(int a) {}");
		shows("marks the parameter after the comma", "int max(int a, [int b])", "Math.max(1, |");
		shows("marks the parameter before one that follows", "int max([int a], int b)", "Math.max(|, 2);");
		shows("picks the overload that takes what is written", "double max(double a, [double b])",
				"Math.max(1.0, |");
		Check.that("lists every overload", () -> Check.equal(4, at(JDK, "Math.max(1, |").signatures().size()));
		shows("fills in the type arguments of the receiver", "boolean add([String e])", list + "xs.add(|");
		shows("shows a constructor", "ArrayList([int initialCapacity])", "new java.util.ArrayList<String>(1|");
		shows("shows a constructor of the person's class", "Dog([String name])",
				"class Dog {\n  Dog(String name) {}\n}", "new Dog(|);");
		shows("shows the constructor that super calls", "A([int x])", "class A {\n  A(int x) {}\n}",
				"class B extends A {\n  B() {\n    super(|);\n  }\n}");
		shows("shows a method imported by name", "List<T> asList([T... a])",
				"import static java.util.Arrays.asList;", "asList(|");
		shows("stays on the last parameter of a varargs method", "String format(String format, [Object... args])",
				"String.format(\"%d %d\", 1, |");
		shows("marks nothing past the last parameter", "int twice(int n)", twice, "twice(1, |");

		String pair = "import java.util.*;\nvoid f(Map<String, Integer> map, int n) {}";
		shows("counts arguments as javac does, not the commas of type arguments",
				"void f(Map<String, Integer> map, [int n])", pair, "f(new HashMap<String, Integer>(), |");
		shows("is not split by the comma of type arguments in the argument being written",
				"void f([Map<String, Integer> map], int n)", pair, "f(new HashMap<String, Integer>()|");
		shows("shows the innermost call", "int max(int a, [int b])", "Math.abs(Math.max(1, |");
		shows("is not misled by a call that is closed", "int max(int a, [int b])", "Math.max(Math.abs(1), |");
		shows("looks through brackets that only group", "int abs([int a])", "Math.abs((1 + |");
		shows("is not misled by brackets and commas in texts and comments", "int max(int a, [int b])",
				"Math.max(/* ,( */ \"a,)(\".length(), |");
		shows("shows a call inside a lambda", "int abs([int a])", list + "xs.forEach(x -> Math.abs(|");

		nothing("shows nothing outside a call", "int a = |1;");
		nothing("shows nothing in the condition of an if", "int a = 1;\nif (a| > 0) {}");
		nothing("shows nothing in the head of a loop", "for (int i = 0; |");
		nothing("shows nothing in the parameters of a declaration", "void f(int a, |");
		nothing("shows nothing for a method that is not known", "nothing(|");
		nothing("shows nothing in grouping brackets alone", "int a = (1 + |2);");
		nothing("shows nothing in the body of a lambda", list + "xs.forEach(x -> {\n  |");

		doc("takes the first sentence of the person's description", "Doubles a number.", twice, "twice(|");
		doc("takes the first sentence from src.zip",
				"Returns the greater of two int values.", "Math.max(1, |");
		Check.that("leaves names and descriptions out without src.zip", () -> {
			var found = at(NO_SOURCES, "Math.max(1, |");
			Check.equal("int max(int, [int])", marked(found));
			Check.equal("", found.signatures().get(found.active()).doc());
		});
	}
}
