public class VarTests {
	/** The type the joined file gives the one `var` of an earlier block. */
	static void types(String name, String declaration, String expected) {
		Check.that(name, () -> {
			var source = Note.of(declaration, "").join().source();
			var line = source.lines().filter(each -> each.startsWith("static ") && each.contains(" x")).findFirst();
			Check.equal("static " + expected, line.orElse("no field x in\n" + source));
		});
	}

	public static void main(String[] args) {
		types("writes a primitive type", "var x = 1L;", "long x = 1L;");
		types("writes a generic type with its arguments",
				"var x = new ArrayList<String>();", "java.util.ArrayList<java.lang.String> x = new ArrayList<String>();");
		types("writes an array type", "var x = new int[2][3];", "int[][] x = new int[2][3];");
		types("writes a wildcard it captured",
				"var x = Integer.class.asSubclass(Number.class).getSuperclass();",
				"java.lang.Class<?> x = Integer.class.asSubclass(Number.class).getSuperclass();");
		types("writes a mix of types as its first bound",
				"var x = List.of(1, 2.0).get(0);",
				"java.lang.Number x = List.of(1, 2.0).get(0);");
		types("writes an anonymous class as what it implements",
				"var x = new Runnable() { public void run() {} };",
				"java.lang.Runnable x = new Runnable() { public void run() {} };");

		Check.that("gives a member class of the note its type", () -> Check.equal("",
				Note.errors("class Dog { String name; }", "var d = new Dog();\nvar e = d;", "e.name.strip();")));

		Check.that("finds a var type through fields, methods and other vars", () -> Check.equal("",
				Note.errors("int size = 2;\nString word() { return \"a\"; }\nvar a = word();\nvar b = a.repeat(size);",
						"var c = b;\nfinal var n = c.length();\nint total = n + size;")));

		Check.that("uses the type it found, so a wrong use is an error", () -> Check.equal(
				"0:8 incompatible types: java.lang.String cannot be converted to int",
				Note.errors("var word = \"a\";", "int n = word;")));

		Check.that("reports only the cause when a var type cannot be found", () -> Check.equal(
				"0:8 cannot find symbol / symbol: variable missing",
				Note.errors("var q = missing;\nq.anything();\nint n = q;")));

		Check.that("says where a var type could not be found", () -> {
			var note = Note.of("var a = 1;", "var b = null;");
			Check.equal(java.util.List.of(note.text().indexOf("var b")), note.join().unresolvedVars());
		});

		Check.that("keeps the type of a var when a later block takes a name it came from", () -> Check.equal("",
				Note.errors("int x = 1;", "var y = x;", "var w = y;", "String x = \"a\";", "int z = y + w;")));

		Check.that("keeps the type of a var when a later block replaces the method it came from", () -> Check.equal("",
				Note.errors("int f() { return 1; }\nvar y = f();", "String f() { return \"\"; }", "int z = y;")));

		Check.that("keeps the type of a var when the current block takes a name it came from", () -> Check.equal("",
				Note.errors("int x = 1;", "var y = x;", "String x = \"a\";\nint z = y;")));

		Check.that("adds the semicolon an earlier var left out", () -> Check.equal("",
				Note.errors("var x = 5", "var y = x", "int z = y;")));
	}
}
