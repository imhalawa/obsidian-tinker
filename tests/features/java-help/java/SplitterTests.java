import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.stream.Collectors;

public class SplitterTests {
	/** One piece per line: kind, start and the text with line breaks shown. */
	static String pieces(String block) {
		return Splitter.split(block).stream()
				.map(piece -> piece.kind() + " " + piece.start() + " [" + piece.text().replace("\n", "|") + "]"
						+ (piece.broken() ? " broken" : "")
						+ (piece.bare() ? " bare" : "")
						+ (piece.missingSemicolon() ? " no-semicolon" : ""))
				.collect(Collectors.joining("\n"));
	}

	static void splits(String name, String block, String... expected) {
		Check.that(name, () -> Check.equal(String.join("\n", expected), pieces(block)));
	}

	public static void main(String[] args) {
		splits("labels an import, a declaration and a statement",
				"import java.util.*;\nint n = 5;\nn++;",
				"IMPORT 0 [import java.util.*;]",
				"DECLARATION 20 [int n = 5;]",
				"STATEMENT 31 [n++;]");
		splits("labels methods and types as declarations",
				"void f() {}\nclass A {}\nrecord R(int a) {}\nenum E { X }\ninterface I {}",
				"DECLARATION 0 [void f() {}]",
				"DECLARATION 12 [class A {}]",
				"DECLARATION 23 [record R(int a) {}]",
				"DECLARATION 42 [enum E { X }]",
				"DECLARATION 55 [interface I {}]");
		splits("labels var and unknown types as declarations",
				"var d = new Dog();\nDog e = d;",
				"DECLARATION 0 [var d = new Dog();]",
				"DECLARATION 19 [Dog e = d;]");
		splits("labels blocks, ifs, loops and calls as statements",
				"{ int z = 1; }\nif (a) b();\nfor (;;) {}\nfoo();",
				"STATEMENT 0 [{ int z = 1; }]",
				"STATEMENT 15 [if (a) b();]",
				"STATEMENT 27 [for (;;) {}]",
				"STATEMENT 39 [foo();]");
		splits("keeps comments with the pieces, a last one too",
				"// first\nint a;\n\n  /** Doc. */\n  void f() {}\n// last",
				"DECLARATION 0 [// first|int a;]",
				"DECLARATION 19 [/** Doc. */|  void f() {}|// last]");
		splits("says when a declaration has no semicolon",
				"int x = 5",
				"DECLARATION 0 [int x = 5] no-semicolon");
		splits("says when a last expression has no semicolon",
				"int x = 1;\nx + 1",
				"DECLARATION 0 [int x = 1;]",
				"STATEMENT 11 [x + 1] bare no-semicolon");
		splits("accepts a bare expression as a statement, as JShell does",
				"1 + 2;",
				"STATEMENT 0 [1 + 2;] bare");
		splits("labels an unnamed variable as a statement",
				"var _ = 5;",
				"STATEMENT 0 [var _ = 5;]");
		splits("marks two lines JShell cannot cut as one broken statement",
				"int n = 5\nString s = \"a\";",
				"STATEMENT 0 [int n = 5|String s = \"a\";] broken");
		splits("does not take a call without its semicolon for a method",
				"IO.println(1)\nIO.println(2)",
				"STATEMENT 0 [IO.println(1)|IO.println(2)] broken");
		splits("keeps an unfinished method as a broken declaration",
				"int a;\nvoid f() {\n  int z = 1;",
				"DECLARATION 0 [int a;]",
				"DECLARATION 7 [void f() {|  int z = 1;] broken");
		splits("keeps a class with a syntax error as a broken declaration",
				"class A { void f( { } }",
				"DECLARATION 0 [class A { void f( { } }] broken");
		splits("keeps offsets with Windows line ends",
				"int a = 1;\r\na++;\r\n",
				"DECLARATION 0 [int a = 1;]",
				"STATEMENT 12 [a++;\r|]");
		splits("leaves the package line out and keeps the offsets",
				"package a.b;\nclass Q {}",
				"DECLARATION 13 [class Q {}]");
		splits("blanks the modifiers JShell ignores on a variable",
				"public static final int x = 1;",
				"DECLARATION 0 [                    int x = 1;]");
		splits("blanks them after an annotation and a comment too",
				"@SuppressWarnings(\"final)\") /* final */ final int y = 1;",
				"DECLARATION 0 [@SuppressWarnings(\"final)\") /* final */       int y = 1;]");
		splits("keeps the modifiers of a method and a type",
				"public static void f() {}\nfinal class A {}",
				"DECLARATION 0 [public static void f() {}]",
				"DECLARATION 26 [final class A {}]");
		splits("gives nothing for a comment alone", "// nothing here\n");

		Check.that("finds a package line after comments", () -> {
			Check.equal(true, Splitter.hasPackage("// note\n/* more */\npackage a.b;\nclass Q {}"));
			Check.equal(false, Splitter.hasPackage("int packaged = 1;"));
			Check.equal(false, Splitter.hasPackage("class Q {}\n// package a;"));
		});

		Check.that("runs none of the code it splits", () -> {
			var file = Path.of("ran-by-splitter").toAbsolutePath();
			var touch = "java.nio.file.Files.createFile(java.nio.file.Path.of(\"" + file.toString().replace("\\", "/") + "\"));";
			var block = touch + "\nvar a = " + touch.replace(";", "") + ";\nstatic int b = 1;\nclass C { static { try { " + touch
					+ " } catch (Exception e) {} } }\nnew C();";

			Check.equal(5, Splitter.split(block).size());
			Check.equal(false, Files.exists(file));
			Check.equal(List.of(), ProcessHandle.current().children().toList());
		});
	}
}
