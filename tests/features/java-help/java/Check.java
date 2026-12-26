import java.util.Objects;

/** Runs named checks and prints one line for each. The Vitest file turns every line into a test. */
final class Check {
	interface Body {
		void run() throws Exception;
	}

	static void that(String name, Body body) {
		try {
			body.run();
			System.out.println("ok\t" + name);
		} catch (Exception | AssertionError | LinkageError failure) {
			var why = failure instanceof AssertionError ? failure.getMessage() : failure.toString();
			System.out.println("fail\t" + name + "\t" + escaped(why));
		}
	}

	static void equal(Object expected, Object actual) {
		if (!Objects.equals(expected, actual)) {
			throw new AssertionError("expected <" + expected + "> but was <" + actual + ">");
		}
	}

	private static String escaped(String text) {
		return String.valueOf(text).replace("\r", "\\r").replace("\n", "\\n").replace("\t", "\\t");
	}
}
