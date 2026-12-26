import java.util.ArrayList;
import java.util.List;
import javax.tools.Diagnostic;

/** A note's Java blocks as the plugin sends them: one text, and where each block starts. */
record Note(String text, List<Integer> starts) {
	static Note of(String... blocks) {
		var starts = new ArrayList<Integer>();
		var text = new StringBuilder();
		for (String block : blocks) {
			if (!starts.isEmpty()) text.append('\n');
			starts.add(text.length());
			text.append(block);
		}
		return new Note(text.toString(), starts);
	}

	Joiner.Joined join() {
		return Joiner.join(text, starts);
	}

	/**
	 * What javac says about the last block, as `line:character message`, both counted from 0
	 * inside that block, the message on one line.
	 */
	static String errors(String... blocks) {
		var note = of(blocks);
		var joined = note.join();
		int current = note.starts().get(note.starts().size() - 1);
		var found = new ArrayList<String>();
		for (var problem : Joiner.analyze(joined).problems()) {
			if (problem.getKind() != Diagnostic.Kind.ERROR) continue;
			int at = joined.toSource((int) problem.getPosition());
			String message = Joiner.clean(problem.getMessage(java.util.Locale.ENGLISH));
			if (at < current || message == null) continue;
			var before = note.text().substring(current, at);
			int line = (int) before.chars().filter(c -> c == '\n').count();
			int character = before.length() - before.lastIndexOf('\n') - 1;
			found.add(line + ":" + character + " " + message.replaceAll("\\s*\n\\s*", " / ").replaceAll(" {2,}", " "));
		}
		return String.join("\n", found);
	}
}
