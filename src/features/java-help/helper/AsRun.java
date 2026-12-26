import com.sun.source.tree.ClassTree;
import com.sun.source.tree.IdentifierTree;
import com.sun.source.tree.MemberReferenceTree;
import com.sun.source.tree.MemberSelectTree;
import com.sun.source.tree.MethodTree;
import com.sun.source.tree.NewClassTree;
import com.sun.source.tree.Tree;
import com.sun.source.util.TreePath;
import com.sun.source.util.TreePathScanner;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import javax.lang.model.element.Element;
import javax.lang.model.element.ElementKind;
import javax.lang.model.element.ExecutableElement;
import javax.lang.model.element.Modifier;
import javax.lang.model.element.PackageElement;
import javax.lang.model.element.TypeElement;
import javax.lang.model.util.Elements;

/**
 * What the Run button refuses in the current block and javac lets through in the joined class. The
 * Run session makes each piece a class of its own, and what is outside a class in the note a public
 * member of it.
 */
final class AsRun {
	/** JShell refuses these as the name of a method outside a class. */
	private static final Set<String> OBJECT_METHODS =
			Set.of("equals", "getClass", "hashCode", "notify", "notifyAll", "toString", "wait");

	private final Joiner.Joined note;
	private final Splitter.Reading reading;
	private final List<Diagnostics.Found> found = new ArrayList<>();

	private AsRun(Joiner.Joined note, Splitter.Reading reading) {
		this.note = note;
		this.reading = reading;
	}

	/** `reading` is the joined note, analyzed. */
	static List<Diagnostics.Found> check(Joiner.Joined note, Splitter.Reading reading) {
		var check = new AsRun(note, reading);
		if (Splitter.hasPackage(note.note().substring(note.currentStart()))) check.packageBlock();
		else check.session();
		return check.found;
	}

	/** It runs as a file of its own, and a compact source file cannot have a package. */
	private void packageBlock() {
		if (!note.currentIsLoose()) return;
		int at = Splitter.codeStart(note.note(), note.currentStart());
		add(at, at + "package".length(), "package", "compact source file should not have package declaration");
	}

	private void session() {
		for (var type : reading.unit().getTypeDecls()) {
			if (!(type instanceof ClassTree hidden) || !hidden.getSimpleName().contentEquals(Joiner.CLASS)) continue;
			var path = TreePath.getPath(reading.unit(), hidden);
			for (Tree member : hidden.getMembers()) {
				if (at(member) < note.currentStart()) continue;
				if (member instanceof MethodTree method) method(method);
				if (member instanceof ClassTree declared) type(new TreePath(path, declared), declared);
			}
			privateAccess(path);
		}
	}

	private void method(MethodTree method) {
		String name = method.getName().toString();
		// The helper's own methods.
		if (name.startsWith("$")) return;
		var flags = method.getModifiers().getFlags();
		for (Modifier refused : List.of(Modifier.SYNCHRONIZED, Modifier.NATIVE)) {
			if (flags.contains(refused)) {
				word(at(method), refused.toString(), "modifier", "Modifier '" + refused + "' not permitted");
			}
		}
		if (OBJECT_METHODS.contains(name)) {
			word(at(method), name, "name", "JShell method names must not match Object methods: " + name);
		}
	}

	/** A type outside a class. It is public in the session, and nothing is compiled with it. */
	private void type(TreePath path, ClassTree type) {
		if (type.getModifiers().getFlags().contains(Modifier.SEALED) && type.getPermitsClause().isEmpty()) {
			word(at(type), "sealed", "sealed", "sealed class must have subclasses");
		}
		if (type.getKind() != Tree.Kind.RECORD) return;
		Elements elements = reading.task().getElements();
		for (Tree member : type.getMembers()) {
			if (!(reading.trees().getElement(new TreePath(path, member)) instanceof ExecutableElement constructor)
					|| constructor.getKind() != ElementKind.CONSTRUCTOR
					|| elements.getOrigin(constructor) != Elements.Origin.EXPLICIT
					|| !elements.isCanonicalConstructor(constructor)
					|| constructor.getModifiers().contains(Modifier.PUBLIC)) continue;
			String name = type.getSimpleName().toString();
			word(at(member), name, "record", "invalid canonical constructor in record " + name
					+ "\n(write public before it)");
		}
	}

	/** A private member is for its own piece only. A modifier outside a class is ignored. */
	private void privateAccess(TreePath hidden) {
		Element outside = reading.trees().getElement(hidden);
		new TreePathScanner<Void, Void>() {
			@Override
			public Void visitIdentifier(IdentifierTree tree, Void unused) {
				access(getCurrentPath(), outside);
				return null;
			}

			@Override
			public Void visitMemberSelect(MemberSelectTree tree, Void unused) {
				access(getCurrentPath(), outside);
				return super.visitMemberSelect(tree, null);
			}

			@Override
			public Void visitMemberReference(MemberReferenceTree tree, Void unused) {
				access(getCurrentPath(), outside);
				return super.visitMemberReference(tree, null);
			}

			@Override
			public Void visitNewClass(NewClassTree tree, Void unused) {
				access(getCurrentPath(), outside);
				return super.visitNewClass(tree, null);
			}
		}.scan(hidden, null);
	}

	private void access(TreePath use, Element outside) {
		var positions = reading.trees().getSourcePositions();
		long start = positions.getStartPosition(reading.unit(), use.getLeaf());
		long end = positions.getEndPosition(reading.unit(), use.getLeaf());
		// The written type of a `var` is not from the note.
		if (start < 0 || end <= start || !note.isCopied((int) start)) return;
		int from = note.toSource((int) start);
		Element element = reading.trees().getElement(use);
		if (from < note.currentStart() || element == null || !isPrivate(element, outside)) return;
		int declared = declaredAt(element);
		if (declared < 0 || note.samePiece(from, declared)) return;
		int to = note.toSource((int) end - 1) + 1;
		add(from, to, "private", name(element) + " has private access in " + owner(element));
	}

	/** Whether it, or a type it is in, is private inside a type of the note. */
	private static boolean isPrivate(Element element, Element outside) {
		for (Element one = element; one != null && !(one instanceof PackageElement); one = one.getEnclosingElement()) {
			if (one.getEnclosingElement() == outside) return false;
			if (one.getModifiers().contains(Modifier.PRIVATE)) return true;
		}
		return false;
	}

	/** The note offset where it is declared, or where what it is part of is. -1 for one not from the note. */
	private int declaredAt(Element element) {
		for (Element one = element; one != null; one = one.getEnclosingElement()) {
			var path = reading.trees().getPath(one);
			if (path == null || path.getCompilationUnit() != reading.unit()) continue;
			int at = at(path.getLeaf());
			if (at >= 0) return at;
		}
		return -1;
	}

	private static String name(Element element) {
		if (element instanceof TypeElement type) return written(type);
		if (element.getKind() == ElementKind.CONSTRUCTOR) return element.getEnclosingElement().getSimpleName() + "()";
		return element.getSimpleName() + (element instanceof ExecutableElement ? "()" : "");
	}

	private static String owner(Element element) {
		return element.getEnclosingElement() instanceof TypeElement type ? written(type) : "its class";
	}

	/** The name without the helper's class. */
	private static String written(TypeElement type) {
		String name = type.getQualifiedName().toString();
		return name.isEmpty() ? "an anonymous class" : name.replace(Joiner.CLASS + ".", "");
	}

	/** The note offset where a tree starts, or -1. */
	private int at(Tree tree) {
		long start = reading.trees().getSourcePositions().getStartPosition(reading.unit(), tree);
		return start < 0 || start >= note.source().length() ? -1 : note.toSource((int) start);
	}

	/** Covers the first `word` of the note from `from` on. */
	private void word(int from, String word, String code, String message) {
		int at = note.note().indexOf(word, from);
		if (at >= 0) add(at, at + word.length(), code, message);
	}

	private void add(int from, int to, String code, String message) {
		found.add(new Diagnostics.Found(from, to, "tinker.run." + code, message));
	}
}
