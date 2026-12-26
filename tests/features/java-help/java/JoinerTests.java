import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;

public class JoinerTests {
	static void compiles(String name, String... blocks) {
		Check.that(name, () -> Check.equal("", Note.errors(blocks)));
	}

	static void reports(String name, String expected, String... blocks) {
		Check.that(name, () -> Check.equal(expected, Note.errors(blocks)));
	}

	public static void main(String[] args) {
		Check.that("puts imports on top, declarations in the class and statements in methods", () -> {
			var source = Note.of("import java.util.List;\nint n = 1;", "void f() {}\nn++;\nf();\nclass A {}")
					.join().source();
			Check.equal(String.join("\n",
					"import java.io.*;",
					"import java.math.*;",
					"import java.net.*;",
					"import java.nio.file.*;",
					"import java.util.*;",
					"import java.util.concurrent.*;",
					"import java.util.function.*;",
					"import java.util.prefs.*;",
					"import java.util.regex.*;",
					"import java.util.stream.*;",
					"import java.util.List;",
					"class $Tinker {",
					"static int n = 1;",
					"",
					"static void f() {}",
					"static class A {}",
					"static Object $s0() throws Throwable {",
					"if (true) {",
					"n++;",
					"}",
					"return null;",
					"}",
					"static Object $s1() throws Throwable {",
					"if (true) {",
					"f();",
					"}",
					"return null;",
					"}",
					"}",
					""), source);
		});

		compiles("knows classes, methods and variables of earlier blocks",
				"class Dog { void bark(int times) {} }", "int twice(int n) { return n * 2; }\nint count = 3;",
				"new Dog().bark(twice(count));");

		Check.that("drops the statements of earlier blocks", () -> {
			var source = Note.of("IO.println(\"earlier\");\nint kept = 1;", "kept++;").join().source();
			Check.equal(false, source.contains("earlier"));
			Check.equal(true, source.contains("static int kept = 1;"));
		});

		reports("gives an error its line and character in the current block",
				"1:11 incompatible types: int cannot be converted to java.lang.String",
				"int earlier = 1;", "int n = 1;\nString s = n;");

		reports("keeps the place right after the static it adds",
				"0:8 incompatible types: java.lang.String cannot be converted to int", "int x = \"a\";");

		reports("does not add a second static", "", "static int a = 1;\npublic static class B {}\nstatic void c() {}");

		Check.that("maps a note offset into the class and back", () -> {
			var note = Note.of("int a = 1;", "int b = a;\nb++;");
			var joined = note.join();
			for (String word : List.of("int a", "b = a", "b++")) {
				int at = note.text().indexOf(word);
				int there = joined.toJoined(at);
				Check.equal(word, joined.source().substring(there, there + word.length()));
				Check.equal(at, joined.toSource(there));
			}
		});

		Check.that("has no place for a statement it dropped", () -> {
			var note = Note.of("old();", "int b;");
			Check.equal(-1, note.join().toJoined(0));
		});

		compiles("lets a last expression leave its semicolon out", "int x = 1;\nx + 1");

		compiles("accepts a bare expression, as JShell does", "int x = 1;\nx + 1;\n\"a\";");

		reports("looks inside a bare expression", "0:0 cannot find symbol / symbol: variable nothing",
				"nothing + 1");

		compiles("lets the last declaration leave its semicolon out, as JShell does", "int x = 5");

		compiles("lets the last import leave its semicolon out", "import java.time.*");

		compiles("lets a return take a value, as JShell does", "int a = 1;\nif (a > 0) return a;");

		reports("asks a return for a value, as JShell does", "0:0 incompatible types: missing return value",
				"return;");

		compiles("accepts a switch that gives a value on its own, as JShell does",
				"var d = 1;\nswitch (d) { case 1 -> 5; default -> { yield 6; } }\nd++;");

		compiles("adds the semicolon an earlier declaration left out", "int x = 5", "x++;");

		reports("sends loose code after a syntax error to javac as it is", "0:9 ';' expected",
				"int n = 5\nString s = \"a\";");

		compiles("imports what the Run session imports", "List<String> xs = new ArrayList<>();");

		compiles("imports it for a block of types alone too", "class A { List<String> names; }");

		reports("imports no more than the session does, also for loose code",
				"0:0 cannot find symbol / symbol: class LocalDate", "LocalDate day = null;");

		compiles("knows them beside the variables of an earlier block",
				"List<String> names = new ArrayList<>();",
				"class Printer { void print() { for (var name : names) name.strip(); } }");

		reports("shares no earlier block with a block that has a package line",
				"1:27 cannot find symbol / symbol: variable a / location: class Q",
				"int a = 1;", "package p;\nclass Q { int f() { return a; } }");

		reports("takes nothing from an earlier block with a package line",
				"0:0 cannot find symbol / symbol: class Q",
				"package p;\nclass Q {}", "Q q;");

		compiles("replaces an earlier variable with a later one", "int x = 1;", "String x = \"a\";", "x.length();");

		compiles("replaces an earlier method that takes the same parameters",
				"int f() { return 1; }", "String f() { return \"\"; }", "f().length();");

		compiles("keeps an earlier method that takes other parameters",
				"void f(int a) {}", "void f(String a) {}", "f(1);\nf(\"a\");");

		compiles("replaces an earlier type", "class A { int old; }", "record A(int x) {}", "new A(1).x();");

		compiles("replaces one of two variables declared together",
				"int a = 1, b = 2;", "String a = \"\";", "a.length();\nb++;");

		compiles("replaces an earlier import of the same name",
				"import java.util.Date;", "import java.sql.Date;", "Date d = null;\nd.toLocalDate();");

		reports("keeps a name declared twice in the current block as an error",
				"1:4 variable a is already defined", "int a = 1;\nint a = 2;");

		Check.that("leaves an earlier piece with a syntax error out and says so", () -> {
			Check.equal("", Note.errors("int k = 1;\nclass B { void f( { }", "k++;"));
			Check.equal(true, Note.of("void f() {", "int k;").join().earlierBroken());
			Check.equal(false, Note.of("int a = 1", "a++;").join().earlierBroken());
		});

		reports("hides its class name in a missing symbol",
				"0:0 cannot find symbol / symbol: variable missing", "missing++;");

		reports("hides its class name from the type of a member class",
				"2:1 cannot find symbol / symbol: method meow() / location: variable d of type Dog",
				"class Dog {}\nDog d = new Dog();\nd.meow();");

		reports("hides its class name in a call with the wrong arguments",
				"1:0 method f cannot be applied to given types; / required: no arguments / found: int"
						+ " / reason: actual and formal argument lists differ in length",
				"void f() {}\nf(1);");

		reports("hides its class name where two methods match",
				"2:0 reference to f is ambiguous / both method f(java.lang.Integer) and method f(java.lang.String) match",
				"void f(Integer a) {}\nvoid f(String a) {}\nf(null);");
		reports("hides its method name", "0:13 variable i is already defined", "{ int i; int i; }");

		reports("sees nothing of the helper's own files",
				"0:0 cannot find symbol / symbol: variable Splitter", "Splitter.split(\"\");");

		reports("puts the error of unfinished code on that code, not on the lines before it",
				"2:10 reached end of file while parsing", "int a;\na++;\nvoid f() {");

		reports("puts the error of an unfinished statement at its end", "1:11 reached end of file while parsing",
				"int a = 1;\nif (true) {");

		compiles("compiles every kind of declaration",
				"record R(int a) {}\nenum E { A }\nsealed interface S permits C {}\nfinal class C implements S {}\n"
						+ "@interface N {}\nabstract class B {}\n<T> T same(T t) { return t; }\nvoid main() { IO.println(same(1)); }");

		compiles("accepts a module import written in a block", "import module java.base;\nList<String> names;");

		compiles("compiles blocks with Windows line ends", "int a = 1;\r\nclass Q {}\r", "a++;\r\nnew Q();\r");

		compiles("replaces one of two variables declared without values",
				"int a, b;", "String a = \"\";", "a.length();\nb = 1;");

		compiles("replaces one of two array variables", "int a[], b[] = {};", "String b = \"\";",
				"b.length();\na = new int[0];");

		reports("reports a half typed import where it is", "1:17 <identifier> expected",
				"int a = 1;", "var b = a;\nimport java.util.");

		Check.that("reads a half typed import above other code without failing", () -> {
			var errors = Note.errors("var a = 1;", "import java.util.\nvar b = a;\nb++;");
			Check.equal("1:3 ';' expected", errors.lines().findFirst().orElse(""));
		});

		Check.that("keeps the note and where its current block starts", () -> {
			var note = Note.of("int a;", "a++;");
			Check.equal(note.text(), note.join().note());
			Check.equal(7, note.join().currentStart());
		});

		Check.that("finds the piece at a note offset", () -> {
			var note = Note.of("int a = 1;\nfoo();");
			Check.equal(Splitter.Kind.STATEMENT, note.join().pieceAt(note.text().indexOf("foo")).kind());
			Check.equal(Splitter.Kind.DECLARATION, note.join().pieceAt(0).kind());
		});

		compiles("lets the value of a variable throw a checked exception, as JShell does",
				"var lines = Files.readAllLines(Path.of(\"a\"));",
				"var type = Class.forName(\"java.lang.String\");\nClass<?> other = Class.forName(\"java.lang.Long\");");

		reports("still reports a checked exception in a lambda body",
				"0:31 unreported exception java.lang.InterruptedException; must be caught or declared to be thrown",
				"Runnable r = () -> Thread.sleep(1);");

		compiles("ignores the modifiers of a variable that JShell ignores",
				"public var a = 1;\nstatic var b = 2;", "private final var c = 3;\nprotected var d = 4;\na = b + c + d;");

		compiles("ignores final on a variable, as JShell does", "final int x = 1;", "final var y = 2;\nx = y;\ny = x;");

		reports("keeps final on a local variable", "0:19 cannot assign a value to final variable k",
				"{ final int k = 1; k = 2; }");

		reports("keeps final on a class, as JShell does", "1:16 cannot inherit from final A",
				"final class A {}\nclass B extends A {}");

		compiles("replaces a generic method that names its type variable otherwise",
				"<T> void g(T t) {}", "<U> void g(U u) {}\ng(1);");

		compiles("replaces a method whose parameter type is now written in full",
				"void s(String a) {}", "void s(java.lang.String a) {}\ns(\"\");");

		compiles("replaces a method whose generic parameter is now written in full",
				"void l(List<String>[] a) {}", "void l(java.util.List<Integer>[] a) {}\nl(null);");

		compiles("keeps generic methods with other bounds",
				"<T extends Number> void h(T t) {}", "<T extends CharSequence> void h(T t) {}", "h(1);\nh(\"a\");");

		compiles("keeps overloads for types of two packages with one name",
				"void f(java.util.Date d) {}", "void f(java.sql.Date d) {}", "f(new java.util.Date());");

		Check.that("gives a blank line the place after the statement before it", () -> {
			var note = Note.of("int a;", "a++;\n\n    \na--;");
			var joined = note.join();
			for (int blank : List.of(note.text().indexOf("\n\n") + 1, note.text().indexOf("    ") + 2)) {
				int there = joined.toJoined(blank);
				Check.equal("a++;", there < 4 ? there : joined.source().substring(there - 4, there));
			}
		});

		Check.that("gives an indent the place of the code on its line", () -> {
			var note = Note.of("int a;", "a++;\n    a--;");
			var joined = note.join();
			Check.equal(joined.toJoined(note.text().indexOf("a--")), joined.toJoined(note.text().indexOf("    ")));
		});

		Check.that("gives a blank first line the place of the first code", () -> {
			var note = Note.of("int a;", "\n\na++;");
			var joined = note.join();
			Check.equal(joined.toJoined(note.text().indexOf("a++")), joined.toJoined(7));
		});

		Check.that("gives an empty current block a place in the class", () -> {
			var note = Note.of("int a;", "");
			var joined = note.join();
			int there = joined.toJoined(note.text().length());
			Check.equal("}", there < 0 ? there : joined.source().substring(there, there + 1));
		});

		Check.that("runs none of the code it joins and checks", () -> {
			var file = Path.of("ran-by-joiner").toAbsolutePath();
			var touch = "java.nio.file.Files.createFile(java.nio.file.Path.of(\""
					+ file.toString().replace("\\", "/") + "\"))";

			Note.errors("var a = " + touch + ";", "class C { static { try { " + touch + "; } catch (Exception e) {} } }\n"
					+ "var b = " + touch + ";\n" + touch + ";\nnew C();");

			Check.equal(false, Files.exists(file));
			Check.equal(List.of(), ProcessHandle.current().children().toList());
		});
	}
}
