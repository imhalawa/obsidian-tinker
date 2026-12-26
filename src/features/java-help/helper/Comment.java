import com.sun.source.doctree.DocCommentTree;
import com.sun.source.doctree.DocTree;
import com.sun.source.doctree.EndElementTree;
import com.sun.source.doctree.EntityTree;
import com.sun.source.doctree.IndexTree;
import com.sun.source.doctree.LinkTree;
import com.sun.source.doctree.LiteralTree;
import com.sun.source.doctree.ParamTree;
import com.sun.source.doctree.RawTextTree;
import com.sun.source.doctree.ReturnTree;
import com.sun.source.doctree.SnippetTree;
import com.sun.source.doctree.StartElementTree;
import com.sun.source.doctree.SummaryTree;
import com.sun.source.doctree.SystemPropertyTree;
import com.sun.source.doctree.TextTree;
import com.sun.source.doctree.ThrowsTree;
import com.sun.source.util.DocTrees;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * A doc comment as plain text. Nothing of it is read as HTML or Markdown later, so a comment in a
 * note cannot load anything.
 */
final class Comment {
	private static final int LIMIT = 4000;

	/** Knows which character each entity name stands for. */
	private final DocTrees trees;
	private final StringBuilder out = new StringBuilder();
	/** The code of an open `<pre>`, or null outside one. */
	private StringBuilder code;

	private Comment(DocTrees trees) {
		this.trees = trees;
	}

	static String text(DocTrees trees, DocCommentTree comment) {
		var written = new Comment(trees);
		written.add(comment.getFullBody());
		var parameters = new ArrayList<String>();
		var thrown = new ArrayList<String>();
		String returned = "";
		for (DocTree tag : comment.getBlockTags()) {
			if (tag instanceof ParamTree parameter && !parameter.isTypeParameter()) {
				written.entry(parameters, parameter.getName().getName().toString(), parameter.getDescription());
			} else if (tag instanceof ReturnTree result) {
				returned = written.inline(result.getDescription());
			} else if (tag instanceof ThrowsTree failure) {
				written.entry(thrown, failure.getExceptionName().getSignature(), failure.getDescription());
			}
		}
		var parts = new ArrayList<String>();
		String body = written.end();
		if (!body.isEmpty()) parts.add(body);
		if (!parameters.isEmpty()) parts.add("Parameters:\n" + String.join("\n", parameters));
		if (!returned.isEmpty()) parts.add("Returns: " + returned);
		if (!thrown.isEmpty()) parts.add("Throws:\n" + String.join("\n", thrown));
		String all = String.join("\n\n", parts);
		return all.length() <= LIMIT ? all : all.substring(0, LIMIT) + "…";
	}

	/** The first sentence, or what a method returns when the comment says only that. */
	static String summary(DocTrees trees, DocCommentTree comment) {
		var written = new Comment(trees);
		String first = written.inline(comment.getFirstSentence());
		if (!first.isEmpty()) return first;
		for (DocTree tag : comment.getBlockTags()) {
			if (tag instanceof ReturnTree result) return "Returns " + written.inline(result.getDescription());
		}
		return "";
	}

	/** Lists a tag with its description. One that only says to inherit has nothing to show. */
	private void entry(List<String> list, String name, List<? extends DocTree> description) {
		String said = inline(description);
		if (!said.isEmpty()) list.add("- " + name + ": " + said);
	}

	private String inline(List<? extends DocTree> parts) {
		var written = new Comment(trees);
		written.add(parts);
		return written.end();
	}

	private String end() {
		closeCode();
		return out.toString().strip();
	}

	private void add(List<? extends DocTree> parts) {
		for (DocTree part : parts) add(part);
	}

	private void add(DocTree tree) {
		switch (tree) {
			case TextTree text -> words(text.getBody());
			case RawTextTree markdown -> out.append(markdown.getContent());
			case LiteralTree literal -> words(literal.getBody().getBody());
			case LinkTree link -> {
				if (link.getLabel().isEmpty()) words(name(link.getReference().getSignature()));
				else add(link.getLabel());
			}
			case EntityTree entity -> {
				String character = trees.getCharacters(entity);
				words(character != null ? character : "&" + entity.getName() + ";");
			}
			case StartElementTree element -> open(element.getName().toString().toLowerCase(Locale.ROOT));
			case EndElementTree element -> close(element.getName().toString().toLowerCase(Locale.ROOT));
			case SummaryTree summary -> add(summary.getSummary());
			case ReturnTree result -> {
				words("Returns ");
				add(result.getDescription());
				words(".");
			}
			case IndexTree index -> add(index.getSearchTerm());
			case SystemPropertyTree property -> words(property.getPropertyName().toString());
			case SnippetTree snippet -> {
				if (snippet.getBody() == null) return;
				open("pre");
				words(snippet.getBody().getBody());
				close("pre");
			}
			default -> {}
		}
	}

	/** Outside code, a run of white space is one space, as a browser shows it. */
	private void words(String text) {
		if (code != null) {
			code.append(text);
			return;
		}
		for (int at = 0; at < text.length(); at++) {
			char next = text.charAt(at);
			if (!Character.isWhitespace(next)) {
				out.append(next);
			} else if (!out.isEmpty() && !Character.isWhitespace(out.charAt(out.length() - 1))) {
				out.append(' ');
			}
		}
	}

	private void open(String element) {
		switch (element) {
			case "pre" -> {
				lineBreaks(2);
				code = new StringBuilder();
			}
			case "li" -> {
				lineBreaks(1);
				out.append("- ");
			}
			// A power, such as 2^31.
			case "sup" -> words("^");
			case "br", "tr", "dt", "dd", "ul", "ol" -> lineBreaks(1);
			case "p", "h1", "h2", "h3", "h4", "h5", "h6", "table", "dl", "blockquote" -> lineBreaks(2);
			default -> {}
		}
	}

	private void close(String element) {
		switch (element) {
			case "pre" -> closeCode();
			case "p", "ul", "ol", "table", "dl", "blockquote", "h1", "h2", "h3", "h4", "h5", "h6" -> lineBreaks(2);
			default -> {}
		}
	}

	/** Adds the code of a `<pre>`, indented by two spaces from its own left edge. */
	private void closeCode() {
		if (code == null) return;
		var lines = code.toString().lines().map(String::stripTrailing).toList();
		code = null;
		int edge = lines.stream().filter(line -> !line.isEmpty())
				.mapToInt(line -> line.length() - line.stripLeading().length()).min().orElse(0);
		int first = 0;
		int last = lines.size();
		while (first < last && lines.get(first).isEmpty()) first++;
		while (last > first && lines.get(last - 1).isEmpty()) last--;
		for (String line : lines.subList(first, last)) {
			if (!line.isEmpty()) out.append("  ").append(line.substring(edge));
			out.append('\n');
		}
		out.append('\n');
	}

	/** Ends the line, and leaves at least this many line breaks. Nothing at the start. */
	private void lineBreaks(int wanted) {
		while (!out.isEmpty() && out.charAt(out.length() - 1) == ' ') out.setLength(out.length() - 1);
		if (out.isEmpty()) return;
		int there = 0;
		while (there < out.length() && out.charAt(out.length() - 1 - there) == '\n') there++;
		for (; there < wanted; there++) out.append('\n');
	}

	/** A reference such as `String#length()` as `String.length()`. */
	private static String name(String reference) {
		return (reference.startsWith("#") ? reference.substring(1) : reference).replace('#', '.');
	}
}
