/** Walks Java code and passes over its comments and literals, which may hold any bracket. */
final class Code {
	interface Visitor {
		/** Returns false to stop. */
		boolean visit(int at, char character);
	}

	/** Visits each character from `from` on. Of a literal or a comment it visits nothing. */
	static void walk(String code, int from, Visitor visitor) {
		for (int at = from; at < code.length(); at++) {
			char next = code.charAt(at);
			if (code.startsWith("//", at)) {
				at = code.indexOf('\n', at);
			} else if (code.startsWith("/*", at)) {
				at = code.indexOf("*/", at + 2) + 1;
				if (at == 0) at = -1;
			} else if (code.startsWith("\"\"\"", at)) {
				at = code.indexOf("\"\"\"", at + 3) + 2;
				if (at == 1) at = -1;
			} else if (next == '"' || next == '\'') {
				for (at++; at < code.length() && code.charAt(at) != next && code.charAt(at) != '\n'; at++) {
					if (code.charAt(at) == '\\') at++;
				}
			} else if (!visitor.visit(at, next)) {
				return;
			}
			// What is not closed runs to the end.
			if (at < 0) return;
		}
	}
}
