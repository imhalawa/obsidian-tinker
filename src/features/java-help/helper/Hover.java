import com.sun.source.tree.ClassTree;
import com.sun.source.tree.ErroneousTree;
import com.sun.source.tree.IdentifierTree;
import com.sun.source.tree.MemberSelectTree;
import com.sun.source.tree.MethodTree;
import com.sun.source.tree.NewClassTree;
import com.sun.source.tree.ParameterizedTypeTree;
import com.sun.source.tree.Tree;
import com.sun.source.tree.VariableTree;
import com.sun.source.util.TreePath;
import com.sun.source.util.TreePathScanner;
import java.util.List;
import java.util.Locale;
import java.util.stream.Collectors;
import javax.lang.model.element.Element;
import javax.lang.model.element.ElementKind;
import javax.lang.model.element.ExecutableElement;
import javax.lang.model.element.PackageElement;
import javax.lang.model.element.TypeElement;
import javax.lang.model.element.VariableElement;
import javax.lang.model.type.DeclaredType;
import javax.lang.model.type.ExecutableType;
import javax.lang.model.type.TypeKind;
import javax.lang.model.type.TypeMirror;

/** What the name at a place in the current block of a note is, and what is written about it. */
final class Hover {
	/** `from` and `to` are the offsets of the name in the note. `doc` may be empty. */
	record Found(String signature, String doc, int from, int to) {}

	private static final String NEEDS_SOURCES = "Full descriptions need a JDK with src.zip.";

	static Found find(String note, List<Integer> starts, int offset, Docs docs) {
		int block = starts.get(starts.size() - 1);
		if (offset < block || offset > note.length()) return null;
		int from = offset;
		while (from > block && Character.isJavaIdentifierPart(note.charAt(from - 1))) from--;
		int to = offset;
		while (to < note.length() && Character.isJavaIdentifierPart(note.charAt(to))) to++;
		if (from == to || !Character.isJavaIdentifierStart(note.charAt(from))) return null;
		String word = note.substring(from, to);

		var joined = Joiner.join(note, starts);
		var reading = Joiner.analyze(joined);
		int at = joined.toJoined(from);
		if (at < 0 || !joined.source().startsWith(word, at)) return null;
		var path = named(reading, at, word);
		if (path == null) return null;

		Element element = reading.trees().getElement(path);
		// After `new`, a class name stands for the constructor that is called.
		var created = creation(path);
		TypeMirror receiver = null;
		if (created != null) {
			var constructor = reading.trees().getElement(created);
			if (constructor != null) element = constructor;
			receiver = reading.trees().getTypeMirror(created);
		} else if (path.getLeaf() instanceof MemberSelectTree select) {
			receiver = reading.trees().getTypeMirror(new TreePath(path, select.getExpression()));
		}
		if (element == null || element.getSimpleName().toString().startsWith("$")) return null;

		var doc = docs.of(reading, element);
		String signature = signature(reading, element, receiver instanceof DeclaredType declared ? declared : null,
				doc.parameters());
		if (signature == null) return null;
		String text = doc.text();
		if (text.isEmpty() && element.getKind() == ElementKind.CONSTRUCTOR) {
			text = docs.of(reading, element.getEnclosingElement()).text();
		}
		if (docs.lacksSources(reading, element)) text = NEEDS_SOURCES;
		return new Found(signature, text, from, to);
	}

	/** The `new` this class name belongs to, when it makes no class of its own. */
	private static TreePath creation(TreePath path) {
		Tree named = path.getLeaf();
		var parent = path.getParentPath();
		if (parent.getLeaf() instanceof ParameterizedTypeTree generic && generic.getType() == named) {
			named = generic;
			parent = parent.getParentPath();
		}
		return parent.getLeaf() instanceof NewClassTree created && created.getIdentifier() == named
				&& created.getClassBody() == null ? parent : null;
	}

	/** The tree whose name is this word at this offset of the joined file, or null. */
	private static TreePath named(Splitter.Reading reading, int at, String word) {
		var positions = reading.trees().getSourcePositions();
		var unit = reading.unit();
		String source;
		try {
			source = unit.getSourceFile().getCharContent(true).toString();
		} catch (java.io.IOException impossible) {
			throw new java.io.UncheckedIOException(impossible);
		}
		var found = new TreePath[1];
		new TreePathScanner<Void, Void>() {
			@Override
			public Void visitIdentifier(IdentifierTree tree, Void unused) {
				if (tree.getName().contentEquals(word) && positions.getStartPosition(unit, tree) == at) {
					found[0] = getCurrentPath();
				}
				return null;
			}

			@Override
			public Void visitMemberSelect(MemberSelectTree tree, Void unused) {
				if (tree.getIdentifier().contentEquals(word)
						&& positions.getEndPosition(unit, tree) - word.length() == at) found[0] = getCurrentPath();
				return super.visitMemberSelect(tree, unused);
			}

			@Override
			public Void visitVariable(VariableTree tree, Void unused) {
				if (tree.getName().contentEquals(word)) declaration(tree, tree.getType(), tree.getModifiers());
				return super.visitVariable(tree, unused);
			}

			@Override
			public Void visitMethod(MethodTree tree, Void unused) {
				// javac calls a constructor `<init>`, and the source gives it the class's name.
				boolean constructor = tree.getName().contentEquals("<init>")
						&& getCurrentPath().getParentPath().getLeaf() instanceof ClassTree owner
						&& owner.getSimpleName().contentEquals(word);
				if (tree.getName().contentEquals(word) || constructor) {
					declaration(tree, tree.getReturnType(), tree.getModifiers());
				}
				return super.visitMethod(tree, unused);
			}

			@Override
			public Void visitClass(ClassTree tree, Void unused) {
				if (tree.getSimpleName().contentEquals(word)) declaration(tree, null, tree.getModifiers());
				return super.visitClass(tree, unused);
			}

			@Override
			public Void visitErroneous(ErroneousTree tree, Void unused) {
				return scan(tree.getErrorTrees(), unused);
			}

			/** A declaration's name is the first such word after its type, or after its modifiers. */
			private void declaration(Tree tree, Tree type, Tree modifiers) {
				long after = type == null ? -1 : positions.getEndPosition(unit, type);
				if (after < 0) after = positions.getEndPosition(unit, modifiers);
				if (after < 0) after = positions.getStartPosition(unit, tree);
				if (after >= 0 && after <= at && wordFrom(source, word, (int) after) == at) {
					found[0] = getCurrentPath();
				}
			}
		}.scan(unit, null);
		return found[0];
	}

	/** Where `word` first stands on its own from `from` on, or -1. */
	private static int wordFrom(String text, String word, int from) {
		for (int at = text.indexOf(word, from); at >= 0; at = text.indexOf(word, at + 1)) {
			int after = at + word.length();
			if ((at == 0 || !Character.isJavaIdentifierPart(text.charAt(at - 1)))
					&& (after >= text.length() || !Character.isJavaIdentifierPart(text.charAt(after)))) return at;
		}
		return -1;
	}

	/** How the element is declared, as seen through `receiver`, or null when there is nothing to say. */
	private static String signature(Splitter.Reading reading, Element element, DeclaredType receiver,
			List<String> names) {
		var types = reading.task().getTypes();
		if (element instanceof PackageElement named) return "package " + named.getQualifiedName();
		if (element instanceof TypeElement type) {
			// A name javac cannot find still gets an element, of a kind that says so.
			if (type.asType().getKind() != TypeKind.DECLARED) return null;
			String name = Docs.isFromJdk(reading.task().getElements(), type)
					? type.getQualifiedName().toString()
					: type.getSimpleName().toString();
			if (!type.getTypeParameters().isEmpty()) {
				name += type.getTypeParameters().stream().map(one -> one.getSimpleName().toString())
						.collect(Collectors.joining(", ", "<", ">"));
			}
			String kind = type.getKind() == ElementKind.ANNOTATION_TYPE ? "@interface"
					: type.getKind().name().toLowerCase(Locale.ROOT);
			return kind + " " + name;
		}
		if (!(element instanceof ExecutableElement || element instanceof VariableElement)) return null;
		TypeMirror type = element.asType();
		if (receiver != null) {
			try {
				type = types.asMemberOf(receiver, element);
			} catch (IllegalArgumentException notThrough) {
				// The declared type is then the best there is.
			}
		}
		if (element instanceof ExecutableElement method && type instanceof ExecutableType signature) {
			boolean constructor = method.getKind() == ElementKind.CONSTRUCTOR;
			String name = constructor
					? method.getEnclosingElement().getSimpleName().toString()
					: Written.type(signature.getReturnType()) + " " + method.getSimpleName();
			String thrown = method.getThrownTypes().isEmpty() ? ""
					: method.getThrownTypes().stream().map(Written::type)
							.collect(Collectors.joining(", ", " throws ", ""));
			return name + "(" + String.join(", ", Written.parameters(method, signature, names)) + ")" + thrown;
		}
		// Such as the type of a `var` that could not be found.
		return type.getKind() == TypeKind.ERROR ? null : Written.type(type) + " " + element.getSimpleName();
	}
}
