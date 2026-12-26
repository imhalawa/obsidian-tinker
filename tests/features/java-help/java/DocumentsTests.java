import java.util.List;

public class DocumentsTests {
	static final String URI = "file:///note.java";

	/** Gives the helper one notification, as it arrives over LSP. */
	static void send(String method, String params) throws Exception {
		TinkerJava.handle("{\"jsonrpc\":\"2.0\",\"method\":\"" + method + "\",\"params\":" + params + "}");
	}

	static void blocks(String startLines) throws Exception {
		send("tinker/blocks", "{\"uri\":\"" + URI + "\",\"startLines\":" + startLines + "}");
	}

	static void open(String text) throws Exception {
		send("textDocument/didOpen",
				"{\"textDocument\":{\"uri\":\"" + URI + "\",\"languageId\":\"java\",\"version\":1,\"text\":\"" + text + "\"}}");
	}

	static void change(String text) throws Exception {
		send("textDocument/didChange",
				"{\"textDocument\":{\"uri\":\"" + URI + "\",\"version\":2},\"contentChanges\":[{\"text\":\"" + text + "\"}]}");
	}

	static void close() throws Exception {
		send("textDocument/didClose", "{\"textDocument\":{\"uri\":\"" + URI + "\"}}");
	}

	static String joined() {
		var joined = TinkerJava.documents.join(URI);
		return joined == null ? null : joined.source();
	}

	static void test(String name, Check.Body body) {
		Check.that(name, () -> {
			close();
			body.run();
		});
	}

	public static void main(String[] args) {
		test("joins the blocks of tinker/blocks, the last one as the current block", () -> {
			blocks("[0,2]");
			open("old();\\nint a;\\nnow();");

			var source = joined();

			Check.equal(true, source.contains("static int a;"));
			Check.equal(true, source.contains("now();"));
			Check.equal(false, source.contains("old();"));
		});

		test("takes the new text of didChange", () -> {
			open("int before;");
			change("int after;");

			Check.equal(true, joined().contains("static int after;"));
			Check.equal(false, joined().contains("before"));
		});

		test("takes new blocks before a new text", () -> {
			blocks("[0]");
			open("one();");
			blocks("[0,1]");
			change("one();\\ntwo();");

			Check.equal(false, joined().contains("one();"));
		});

		test("treats a text without tinker/blocks as one block", () -> {
			open("one();\\ntwo();");

			Check.equal(true, joined().contains("one();"));
		});

		test("forgets a closed document and its blocks", () -> {
			blocks("[0,1]");
			open("one();\\ntwo();");
			close();
			Check.equal(null, joined());
			open("one();\\ntwo();");

			Check.equal(true, joined().contains("one();"));
		});

		test("leaves out start lines that make no sense", () -> {
			blocks("[0,\"x\",-4,1,0,99]");
			open("one();\\ntwo();");

			Check.equal(false, joined().contains("one();"));
		});

		test("keeps serving after a notification it cannot read", () -> {
			send("textDocument/didOpen", "{}");
			send("textDocument/didChange", "{\"textDocument\":{\"uri\":\"" + URI + "\"},\"contentChanges\":[]}");
			send("tinker/blocks", "null");
			open("int ok;");

			Check.equal(true, joined().contains("static int ok;"));
		});

		Check.that("turns a line and character into an offset and back", () -> {
			String text = "ab\r\n\ud83d\ude00x\nend";

			Check.equal(6, Documents.offset(text, 1, 2));
			Check.equal(List.of(1, 2), Documents.position(text, 6));
			Check.equal(List.of(2, 3), Documents.position(text, text.length()));
		});

		Check.that("keeps a line and character inside the text", () -> {
			Check.equal(2, Documents.offset("ab\ncd", 0, 99));
			Check.equal(5, Documents.offset("ab\ncd", 99, 0));
		});
	}
}
