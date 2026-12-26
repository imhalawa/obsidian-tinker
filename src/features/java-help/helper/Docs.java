import com.sun.source.tree.ClassTree;
import com.sun.source.tree.MethodTree;
import com.sun.source.tree.Tree;
import com.sun.source.tree.VariableTree;
import com.sun.source.util.DocTrees;
import com.sun.source.util.TreePath;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.stream.Collectors;
import java.util.zip.ZipFile;
import javax.lang.model.element.Element;
import javax.lang.model.element.ElementKind;
import javax.lang.model.element.ExecutableElement;
import javax.lang.model.element.PackageElement;
import javax.lang.model.element.TypeElement;
import javax.lang.model.type.ArrayType;
import javax.lang.model.type.DeclaredType;
import javax.lang.model.type.TypeMirror;
import javax.lang.model.type.TypeVariable;
import javax.lang.model.util.Elements;

/**
 * What is written about an element: the doc comment in the note, or the one in the JDK's src.zip
 * when the JDK has that file. Source is only parsed. Nothing runs.
 */
final class Docs {
	/** `text` and `summary` are empty without a comment. `parameters` are the names in the JDK's source, or null. */
	record Doc(String text, String summary, List<String> parameters) {}

	private static final Doc NONE = new Doc("", "", null);

	private final Path sources;
	/** What the JDK source files read so far say, by element. */
	private final Map<String, Map<String, Doc>> files = new LinkedHashMap<>(16, 0.75f, true) {
		@Override
		protected boolean removeEldestEntry(Map.Entry<String, Map<String, Doc>> eldest) {
			return size() > 32;
		}
	};

	Docs(Path sources) {
		this.sources = sources;
	}

	static Docs ofThisJava() {
		return new Docs(Path.of(System.getProperty("java.home"), "lib", "src.zip"));
	}

	/** Whether this element is the JDK's and the JDK came without the text about it. */
	boolean lacksSources(Splitter.Reading reading, Element element) {
		return !Files.isRegularFile(sources) && isFromJdk(reading.task().getElements(), element);
	}

	static boolean isFromJdk(Elements elements, Element element) {
		var module = elements.getModuleOf(element);
		return module != null && !module.isUnnamed();
	}

	/** A method without a comment of its own says what the one it overrides says. */
	Doc of(Splitter.Reading reading, Element element) {
		var own = direct(reading, element);
		if (!own.text().isEmpty() || element.getKind() != ElementKind.METHOD
				|| !(element.getEnclosingElement() instanceof TypeElement type)) return own;
		var inherited = inherited(reading, (ExecutableElement) element, type, type);
		return new Doc(inherited.text(), inherited.summary(), own.parameters());
	}

	private Doc inherited(Splitter.Reading reading, ExecutableElement method, TypeElement in, TypeElement type) {
		var types = reading.task().getTypes();
		var elements = reading.task().getElements();
		for (TypeMirror above : types.directSupertypes(in.asType())) {
			var parent = (TypeElement) types.asElement(above);
			if (parent == null) continue;
			for (Element member : parent.getEnclosedElements()) {
				if (member instanceof ExecutableElement other && elements.overrides(method, other, type)) {
					var found = direct(reading, other);
					if (!found.text().isEmpty()) return found;
				}
			}
			var found = inherited(reading, method, parent, type);
			if (!found.text().isEmpty()) return found;
		}
		return NONE;
	}

	/** What the element's own comment says. */
	private Doc direct(Splitter.Reading reading, Element element) {
		var trees = DocTrees.instance(reading.task());
		TreePath path = trees.getPath(element);
		if (path != null) return doc(trees, path, null);
		var elements = reading.task().getElements();
		if (!Files.isRegularFile(sources) || !isFromJdk(elements, element)) return NONE;
		Element top = element;
		while (top.getEnclosingElement() != null && !(top.getEnclosingElement() instanceof PackageElement)) {
			top = top.getEnclosingElement();
		}
		if (!(top instanceof TypeElement type)) return NONE;
		String file = elements.getModuleOf(element).getQualifiedName() + "/"
				+ type.getQualifiedName().toString().replace('.', '/') + ".java";
		return files.computeIfAbsent(file, this::read).getOrDefault(key(element), NONE);
	}

	private static Doc doc(DocTrees trees, TreePath path, List<String> parameters) {
		var comment = trees.getDocCommentTree(path);
		return comment == null
				? new Doc("", "", parameters)
				: new Doc(Comment.text(trees, comment), Comment.summary(trees, comment), parameters);
	}

	/** Everything one source file of the JDK says, or nothing when it cannot be read. */
	private Map<String, Doc> read(String file) {
		var found = new HashMap<String, Doc>();
		try (var zip = new ZipFile(sources.toFile())) {
			var entry = zip.getEntry(file);
			if (entry == null) return found;
			var reading = Splitter.read(new String(zip.getInputStream(entry).readAllBytes(), StandardCharsets.UTF_8));
			var trees = DocTrees.instance(reading.task());
			var unit = new TreePath(reading.unit());
			for (Tree type : reading.unit().getTypeDecls()) {
				if (type instanceof ClassTree declared) {
					collect(trees, new TreePath(unit, declared), declared, declared.getSimpleName().toString(), found);
				}
			}
		} catch (IOException failure) {
			System.err.println("The JDK sources cannot be read: " + failure);
		}
		return found;
	}

	private static void collect(DocTrees trees, TreePath path, ClassTree type, String name, Map<String, Doc> found) {
		found.put(name, doc(trees, path, null));
		for (Tree member : type.getMembers()) {
			var at = new TreePath(path, member);
			if (member instanceof ClassTree nested) {
				collect(trees, at, nested, name + "." + nested.getSimpleName(), found);
			} else if (member instanceof MethodTree method) {
				var parameters = method.getParameters().stream().map(one -> one.getName().toString()).toList();
				String types = method.getParameters().stream()
						.map(one -> bare(one.getType().toString()))
						.collect(Collectors.joining(","));
				found.put(name + "#" + method.getName() + "(" + types + ")", doc(trees, at, parameters));
			} else if (member instanceof VariableTree field) {
				found.put(name + "#" + field.getName(), doc(trees, at, null));
			}
		}
	}

	private static String key(Element element) {
		if (element instanceof TypeElement type) return chain(type);
		String owner = chain(element.getEnclosingElement());
		if (!(element instanceof ExecutableElement method)) return owner + "#" + element.getSimpleName();
		String types = method.getParameters().stream()
				.map(one -> erased(one.asType()))
				.collect(Collectors.joining(","));
		return owner + "#" + method.getSimpleName() + "(" + types + ")";
	}

	/** The names of a type and the types around it, such as `Map.Entry`. */
	private static String chain(Element type) {
		return type.getEnclosingElement() instanceof TypeElement outer
				? chain(outer) + "." + type.getSimpleName()
				: type.getSimpleName().toString();
	}

	/** A type as its simple name without type arguments, to match a class file with its source. */
	private static String erased(TypeMirror type) {
		if (type instanceof ArrayType array) return erased(array.getComponentType()) + "[]";
		if (type instanceof DeclaredType declared) return declared.asElement().getSimpleName().toString();
		if (type instanceof TypeVariable variable) return variable.asElement().getSimpleName().toString();
		return type.getKind().name().toLowerCase(Locale.ROOT);
	}

	/** The same for a type as the source writes it, such as `java.util.Map<K, ? extends V>[]`. */
	private static String bare(String written) {
		var plain = new StringBuilder();
		int depth = 0;
		for (int at = 0; at < written.length(); at++) {
			char next = written.charAt(at);
			if (next == '<') depth++;
			else if (next == '>') depth--;
			else if (depth == 0) plain.append(next);
		}
		// What is left of an annotation stands before a space, and the type is the last word.
		String type = plain.toString().strip();
		type = type.substring(type.lastIndexOf(' ') + 1);
		return type.substring(type.lastIndexOf('.') + 1);
	}
}
