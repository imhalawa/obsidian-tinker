import java.util.stream.Collectors;

public class DiagnosticsTests {
	/**
	 * What the helper finds in the last block, one per line: `line:character-line:character message`
	 * in the whole note, both counted from 0, the message on one line.
	 */
	static String found(String... blocks) {
		var joined = Note.of(blocks).join();
		return Diagnostics.find(joined).stream()
				.map(one -> place(joined.note(), one.from()) + "-" + place(joined.note(), one.to()) + " "
						+ one.message().replaceAll("\\s*\n\\s*", " / ").replaceAll(" {2,}", " "))
				.collect(Collectors.joining("\n"));
	}

	private static String place(String note, int offset) {
		var position = Documents.position(note, offset);
		return position.get(0) + ":" + position.get(1);
	}

	static void reports(String name, String expected, String... blocks) {
		Check.that(name, () -> Check.equal(expected, found(blocks)));
	}

	public static void main(String[] args) {
		reports("covers the value of the wrong type", "0:8-0:11 incompatible types: java.lang.String cannot be converted to int",
				"int n = \"x\";");
		reports("covers the unknown name",
				"2:4-2:18 cannot find symbol / symbol: variable undefinedThing",
				"int a;\nint b;\n    undefinedThing++;");
		reports("underlines the last character before a missing semicolon", "0:8-0:9 ';' expected",
				"int n = 5\nString s = \"a\";");
		reports("asks for no semicolon after the last piece, as JShell does", "", "int n = 5");
		reports("underlines one missing inside the last piece", "0:19-0:20 ';' expected",
				"void f() { int a = 1 }");
		reports("asks for the semicolon after a call, not for something else", "0:14-0:15 ';' expected",
				"IO.println(\"a\")\nIO.println(\"b\");");
		reports("underlines the closing brace of a method without a return",
				"2:0-2:1 missing return statement",
				"int f(int a) {\n  if (a > 0) return 1;\n}");
		reports("covers a variable that was not set",
				"2:13-2:14 variable x might not have been initialized",
				"void f() {\n  int x;\n  IO.println(x);\n}");
		reports("covers a call that throws a checked exception",
				"1:2-1:17 unreported exception java.lang.InterruptedException; must be caught or declared to be thrown",
				"void f() {\n  Thread.sleep(1);\n}");
		reports("covers the final variable that is assigned",
				"2:2-2:3 cannot assign a value to final variable x",
				"{\n  final int x = 1;\n  x = 2;\n}");
		reports("keeps an error about a whole class on its first line",
				"0:0-0:29 A is not abstract and does not override abstract method run() in java.lang.Runnable",
				"class A implements Runnable {\n}");
		reports("underlines the last character of unfinished code", "1:10-1:11 reached end of file while parsing",
				"int a = 1;\nif (true) {\n\n");
		reports("leaves a Windows line end out of the range", "0:8-0:9 ';' expected",
				"int n = 5\r\nString s = \"a\";");
		reports("gives places in the whole note", "3:4-3:11 cannot find symbol / symbol: variable missing",
				"int a = 1;\nint b = 2;", "a++;\nb = missing;");
		reports("leaves the errors of earlier blocks to them", "", "int n = \"x\";\nold();", "int ok;");
		reports("finds nothing in code that is right", "", "int x = 1;\nx + 1");

		reports("shows only the syntax errors of a block that has one",
				"0:14-0:15 ';' expected",
				"int a = nothing\nint b = \"x\";");
		reports("shows the errors of meaning again once the syntax is right",
				"0:8-0:15 cannot find symbol / symbol: variable nothing\n"
						+ "1:8-1:11 incompatible types: java.lang.String cannot be converted to int",
				"int a = nothing;\nint b = \"x\";");
		reports("does not hide them for a syntax error in an earlier block",
				"1:8-1:11 incompatible types: java.lang.String cannot be converted to int",
				"void f( {", "int n = \"x\";");

		reports("does not call a name unknown that a broken earlier block may declare", "",
				"class B { void f( { }", "B b;\nb.f();\nmissing++;");
		reports("does not speak of static when a broken earlier block may be the cause", "",
				"void f( {", "Object me = this;");
		reports("still reports other errors after a broken earlier block",
				"1:8-1:11 incompatible types: java.lang.String cannot be converted to int",
				"void f( {", "int n = \"x\";\nmissing++;");

		reports("says so when the type of a var cannot be found", "0:0-0:3 cannot infer type for variable b",
				"var b = null;");
		reports("says it for a call that gives nothing", "0:0-0:3 cannot infer type for variable v",
				"var v = System.out.println();");
		reports("says so for a var made from a call that gives nothing and may throw",
				"0:0-0:3 cannot infer type for variable v", "var v = Thread.sleep(1);");
		reports("does not call a member of an anonymous class missing", "",
				"var c = new Object() { int n; void hi() {} };", "var d = c;\nc.hi();\nd.hi();\nc.n++;");
		reports("does not call one missing in the block that declares it", "",
				"var c = new Object() { void hi() {} };\nc.hi();");
		reports("does not call a member of a mix of types missing", "",
				"var x = List.of(1, \"a\").get(0);\nvar l = List.of(2, \"b\");",
				"x.compareTo(null);\nl.get(0).compareTo(null);");
		reports("says nothing of a type too deep to write", "",
				"var a = new int[1][1][1][1][1][1][1];\na[0][0][0][0][0][0][0]++;");
		reports("still reports other errors beside such a var",
				"2:8-2:11 incompatible types: java.lang.String cannot be converted to int",
				"var c = new Object() { void hi() {} };\nc.hi();\nint n = \"x\";");
		reports("counts a method of Object as no new member",
				"1:0-1:6 cannot find symbol / symbol: method walk() / location: variable r of type java.lang.Runnable",
				"var r = new Runnable() { public void run() {} public String toString() { return \"\"; } };\nr.walk();");
		reports("still reports a member an anonymous class does not add",
				"1:0-1:6 cannot find symbol / symbol: method walk() / location: variable r of type java.lang.Runnable",
				"var r = new Runnable() { public void run() {} };\nr.walk();");
		reports("says so for a var named like the method it calls", "1:0-1:3 cannot infer type for variable x",
				"void x() {}\nvar x = x();");
		reports("says so for a var named like its lambda's parameter", "0:0-0:3 cannot infer type for variable x",
				"var x = x -> x;");

		reports("says only the cause when there is one", "0:8-0:15 cannot find symbol / symbol: variable missing",
				"var q = missing;\nvar r = q;\nq.anything();");
		reports("says it once for vars that hang on each other", "0:0-0:3 cannot infer type for variable a",
				"var a = null;\nvar b = a;\nvar c = b;");
		reports("leaves an unknown var type of an earlier block to it", "", "var a = null;", "var b = a;\nb.run();");
		reports("does not guess about a var that a broken earlier block may explain", "",
				"void f( {", "var q = missing;");

		reports("lets the value of a variable throw a checked exception, as JShell does", "",
				"var lines = java.nio.file.Files.readString(java.nio.file.Path.of(\"a\"));\n"
						+ "java.io.Reader reader = new java.io.FileReader(\"a\");");
		reports("lets an earlier variable throw one too", "",
				"var text = java.nio.file.Files.readString(java.nio.file.Path.of(\"a\"));", "text.strip();");
		reports("still reports it inside a lambda",
				"0:19-0:34 unreported exception java.lang.InterruptedException; must be caught or declared to be thrown",
				"Runnable r = () -> Thread.sleep(1);");
		reports("lets one block declare a name again, as JShell does", "",
				"int a = 1;\nint b = a + 1;\nString a = \"x\";\nString s = a;");
		reports("lets one block declare a method and a class again", "",
				"int f() { return 1; }\nint x = f();\nString f() { return \"\"; }\nString y = f();\n"
						+ "class A { int old; }\nclass A { int now; }\nint z = new A().now;");
		reports("reads what follows a new declaration with the new one",
				"2:8-2:9 incompatible types: java.lang.String cannot be converted to int",
				"int a = 1;\nString a = \"x\";\nint b = a;");
		reports("gives a piece the earlier block's name until this block declares it again", "",
				"int f() { return 1; }", "int x = f();\nString f() { return \"\"; }");
		reports("lets a method use what is declared after a name is declared again", "",
				"void a() { b(); }\nint x = 1;\nint x = 2;\nvoid b() {}");
		reports("still reports a name that a method uses and nothing declares",
				"0:11-0:18 cannot find symbol / symbol: method missing()",
				"void a() { missing(); }\nint x = 1;\nint x = 2;");
		reports("does not let a statement see what is declared below it",
				"0:0-0:1 cannot find symbol / symbol: method f()", "f();\nvoid f() {}");
		reports("does not let a value see a class declared below it",
				"0:0-0:1 cannot find symbol / symbol: class A",
				"A a = null;\nclass A {}");
		reports("lets a method see what is declared below it", "",
				"int a() { return b(); }\nint b() { return 1; }\nint r = a();");

		reports("refuses a compact constructor that is not public, as JShell does",
				"0:18-0:19 invalid canonical constructor in record P / (write public before it)",
				"record P(int x) { P {} }");
		reports("refuses a canonical constructor that is not public",
				"0:18-0:19 invalid canonical constructor in record P / (write public before it)",
				"record P(int x) { P(int x) { this.x = x; } }");
		reports("accepts other constructors of a record", "",
				"record P(int x) { P() { this(1); } }\nclass A { record Q(int x) { Q {} } }");
		reports("refuses a sealed type without permits", "0:0-0:6 sealed class must have subclasses",
				"sealed interface S {}\nrecord A() implements S {}");
		reports("accepts one with permits", "",
				"sealed interface S permits A {}\nfinal class A implements S {}");
		reports("refuses synchronized on a method outside a class",
				"0:0-0:12 Modifier 'synchronized' not permitted", "synchronized void f() {}");
		reports("refuses native on a method outside a class", "0:0-0:6 Modifier 'native' not permitted",
				"native void f();");
		reports("refuses a method named like one of Object",
				"0:8-0:14 JShell method names must not match Object methods: equals",
				"boolean equals(int a) { return true; }\nclass A { boolean equals(int a) { return true; } }");
		reports("refuses a private member of another piece", "1:8-1:17 x has private access in A",
				"class A { private int x; }\nint y = new A().x;");
		reports("refuses a private constructor of an earlier block", "1:8-1:15 A() has private access in A",
				"class A { private A() {} }", "var a = new A();");
		reports("lets a piece use its own private members", "",
				"class A { private int x; class B { int y = x; } int f() { return new A().x; } }\n"
						+ "private int z = 1;\nint w = z;");
		reports("refuses loose code in a block with a package line",
				"0:0-0:7 compact source file should not have package declaration", "package p;\nint x = 1;");

		reports("still reports it inside a class written in a value",
				"0:37-0:52 unreported exception java.lang.InterruptedException; must be caught or declared to be thrown",
				"Object o = new Object() { void f() { Thread.sleep(1); } };");
	}
}
