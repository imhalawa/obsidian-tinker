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
		reports("underlines it at the end of the note too", "0:8-0:9 ';' expected",
				"int n = 5");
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
				"1:0-1:1 cannot assign a value to static final variable x",
				"final int x = 1;\nx = 2;");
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
	}
}
