import com.sun.source.tree.ErroneousTree;
import com.sun.source.tree.IdentifierTree;
import com.sun.source.tree.ImportTree;
import com.sun.source.tree.MemberSelectTree;
import com.sun.source.tree.Scope;
import com.sun.source.util.TreePath;
import com.sun.source.util.TreePathScanner;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;
import javax.lang.model.element.Element;
import javax.lang.model.element.ElementKind;
import javax.lang.model.element.ExecutableElement;
import javax.lang.model.element.Modifier;
import javax.lang.model.element.NestingKind;
import javax.lang.model.element.PackageElement;
import javax.lang.model.element.TypeElement;
import javax.lang.model.type.ArrayType;
import javax.lang.model.type.DeclaredType;
import javax.lang.model.type.ExecutableType;
import javax.lang.model.type.IntersectionType;
import javax.lang.model.type.TypeKind;
import javax.lang.model.type.TypeMirror;
import javax.lang.model.type.TypeVariable;
import javax.lang.model.type.WildcardType;
import javax.lang.model.util.Elements;

/**
 * What can be written at a place in the current block of a note. The word there is replaced by a
 * marker, the note is joined as for errors, and javac says what may stand where the marker is.
 * Nothing runs.
 */
final class Completion {
	/** `kind` is an LSP completion item kind. `imported` is the class to import, or null. */
	record Item(String label, int kind, String detail, String imported) {}

	/** The items in the order to list them. An import goes before `importLine` of the note. */
	record Found(List<Item> items, int importLine) {}

	private static final String MARK = "$Here";
	private static final int LIMIT = 200;
	/** After one of these the marker needs no `;`. */
	private static final String SEPARATORS = ";),.](=<>+-*/&|?:{[";

	private static final int METHOD = 2;
	private static final int FIELD = 5;
	private static final int VARIABLE = 6;
	private static final int CLASS = 7;
	private static final int INTERFACE = 8;
	private static final int PACKAGE = 9;
	private static final int ENUM = 13;
	private static final int CONSTANT = 20;

	/** Lower groups are listed first. */
	private static final int LOCAL = 0;
	private static final int OWN = 1;
	private static final int STATIC_BY_INSTANCE = 2;
	private static final int FROM_OBJECT = 3;
	private static final int COMMON_TYPE = 4;
	private static final int TYPE = 5;

	private static final Found NOTHING = new Found(List.of(), -1);

	/** The public types of java.base, read once. */
	private static List<String> baseTypes;

	static Found find(String note, List<Integer> starts, int offset) {
		int block = starts.get(starts.size() - 1);
		if (offset < block || offset > note.length()) return NOTHING;
		int from = offset;
		while (from > block && Character.isJavaIdentifierPart(note.charAt(from - 1))) from--;
		int to = offset;
		while (to < note.length() && Character.isJavaIdentifierPart(note.charAt(to))) to++;
		String typed = note.substring(from, offset);

		String after = note.substring(to);
		String next = after.stripLeading();
		boolean separated = !next.isEmpty() && SEPARATORS.indexOf(next.charAt(0)) >= 0;
		var search = Search.in(note.substring(0, from) + MARK + (separated ? "" : ";") + after, starts);
		// Unfinished code may only be readable when what follows the cursor is left out.
		if (search.path == null) {
			search = Search.in(note.substring(0, from) + MARK + closers(note.substring(block, from)), starts);
		}
		return search.path == null ? NOTHING : search.found(typed);
	}

	/** The brackets that are open at the end of the code, closed, with the `;` a statement needs. */
	private static String closers(String code) {
		var open = new ArrayDeque<Character>();
		for (int at = 0; at < code.length(); at++) {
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
			} else if (next == '(' || next == '[' || next == '{') {
				open.push(next);
			} else if ((next == ')' || next == ']' || next == '}') && !open.isEmpty()) {
				open.pop();
			}
			// What is not closed runs to the end.
			if (at < 0) break;
		}
		var closed = new StringBuilder();
		boolean ended = false;
		for (char bracket : open) {
			if (bracket == '{' && !ended) {
				closed.append(';');
				ended = true;
			}
			closed.append(bracket == '(' ? ')' : bracket == '[' ? ']' : '}');
		}
		return ended ? closed.toString() : closed.append(';').toString();
	}

	/** A method shows its signature with the fewest parameters, and how many more there are. */
	private static final class Candidate {
		final String label;
		final int kind;
		final int group;
		final String imported;
		String detail;
		int parameters;
		int more;

		Candidate(String label, int kind, int group, String detail, String imported, int parameters) {
			this.label = label;
			this.kind = kind;
			this.group = group;
			this.detail = detail;
			this.imported = imported;
			this.parameters = parameters;
		}

		Item item() {
			return new Item(label, kind, more == 0 ? detail : detail + " (+" + more + ")", imported);
		}
	}

	/** One reading of the note with the marker in it. `path` is where the marker is, or null. */
	private static final class Search {
		final Joiner.Joined joined;
		final Splitter.Reading reading;
		final Elements elements;
		final TreePath path;
		final Map<String, Candidate> candidates = new LinkedHashMap<>();
		String typed;

		private Search(Joiner.Joined joined) {
			this.joined = joined;
			reading = Joiner.analyze(joined);
			elements = reading.task().getElements();
			path = marker();
		}

		static Search in(String marked, List<Integer> starts) {
			return new Search(Joiner.join(marked, starts));
		}

		private TreePath marker() {
			var found = new TreePath[1];
			new TreePathScanner<Void, Void>() {
				@Override
				public Void visitIdentifier(IdentifierTree tree, Void unused) {
					if (tree.getName().contentEquals(MARK)) found[0] = getCurrentPath();
					return null;
				}

				@Override
				public Void visitMemberSelect(MemberSelectTree tree, Void unused) {
					if (tree.getIdentifier().contentEquals(MARK)) found[0] = getCurrentPath();
					return super.visitMemberSelect(tree, unused);
				}

				@Override
				public Void visitErroneous(ErroneousTree tree, Void unused) {
					return scan(tree.getErrorTrees(), unused);
				}
			}.scan(reading.unit(), null);
			return found[0];
		}

		Found found(String typed) {
			this.typed = typed;
			var scope = reading.trees().getScope(path);
			if (path.getLeaf() instanceof MemberSelectTree select) afterDot(select, scope);
			// A marker after a dot that javac did not read as a member, as in `3.`, has no names.
			else if (!followsDot()) names(scope);

			int importLine = importLine();
			var items = candidates.values().stream()
					// A name whose import has no place to go would not compile.
					.filter(one -> one.imported == null || importLine >= 0)
					.sorted(Comparator.<Candidate, Boolean>comparing(one -> !one.label.startsWith(typed))
							.thenComparingInt(one -> one.group)
							.thenComparing(one -> one.label)
							.thenComparing(one -> one.detail))
					.limit(LIMIT)
					.map(Candidate::item)
					.toList();
			return new Found(items, importLine);
		}

		private boolean followsDot() {
			int at = joined.note().indexOf(MARK, joined.currentStart()) - 1;
			while (at >= 0 && Character.isWhitespace(joined.note().charAt(at))) at--;
			return at >= 0 && joined.note().charAt(at) == '.';
		}

		private boolean matches(CharSequence name) {
			return name.length() > 0 && name.charAt(0) != '$'
					&& name.toString().regionMatches(true, 0, typed, 0, typed.length());
		}

		private void offer(String key, Candidate candidate) {
			var old = candidates.putIfAbsent(key, candidate);
			if (old == null || candidate.kind != METHOD || old.group != candidate.group) return;
			old.more++;
			if (candidate.parameters < old.parameters) {
				old.parameters = candidate.parameters;
				old.detail = candidate.detail;
			}
		}

		// ---- after a dot ----

		private void afterDot(MemberSelectTree select, Scope scope) {
			var before = new TreePath(path, select.getExpression());
			var element = reading.trees().getElement(before);
			if (element instanceof PackageElement named) {
				inPackage(named);
				return;
			}
			TypeMirror type = reading.trees().getTypeMirror(before);
			if (type == null) return;
			boolean ofType = element != null && (element.getKind().isClass() || element.getKind().isInterface());
			while (type instanceof TypeVariable variable) type = variable.getUpperBound();
			if (type instanceof IntersectionType both) type = both.getBounds().get(0);
			if (type.getKind() == TypeKind.ARRAY) {
				if (matches("length")) offer("length", new Candidate("length", FIELD, OWN, "int length", null, 0));
				type = elements.getTypeElement("java.lang.Object").asType();
			}
			if (type.getKind() == TypeKind.DECLARED) members((DeclaredType) type, ofType, scope);
		}

		private void members(DeclaredType type, boolean ofType, Scope scope) {
			var owner = (TypeElement) type.asElement();
			for (Element member : elements.getAllMembers(owner)) {
				var kind = member.getKind();
				boolean nested = kind.isClass() || kind.isInterface();
				boolean isStatic = member.getModifiers().contains(Modifier.STATIC);
				if (!matches(member.getSimpleName()) || !(nested || kind.isField() || kind == ElementKind.METHOD)) continue;
				// A type name reaches what is static, a value what is not and a class's static members.
				if (ofType ? !nested && !isStatic
						: nested || isStatic && member.getEnclosingElement().getKind().isInterface()) continue;
				if (!reading.trees().isAccessible(scope, member, type)) continue;
				int group = isObject(member.getEnclosingElement()) ? FROM_OBJECT
						: !ofType && isStatic ? STATIC_BY_INSTANCE : OWN;
				member(member, ofType || isStatic ? null : type, group);
			}
		}

		private static boolean isObject(Element element) {
			return element instanceof TypeElement type && type.getQualifiedName().contentEquals("java.lang.Object");
		}

		/** `in` is the type a member is seen through, so its type variables are filled in. */
		private void member(Element member, DeclaredType in, int group) {
			String name = member.getSimpleName().toString();
			TypeMirror type = member.asType();
			if (in != null) {
				try {
					type = reading.task().getTypes().asMemberOf(in, member);
				} catch (IllegalArgumentException notThrough) {
					// The declared type is then the best there is.
				}
			}
			if (member instanceof ExecutableElement method && type instanceof ExecutableType signature) {
				offer(name + "()", new Candidate(name, METHOD, group, signature(method, signature), null,
						method.getParameters().size()));
			} else if (member instanceof TypeElement nested) {
				offer(name, new Candidate(name, kindOf(nested), group, packageOf(nested), null, 0));
			} else {
				int kind = member.getKind() == ElementKind.ENUM_CONSTANT ? CONSTANT
						: member.getKind().isField() ? FIELD : VARIABLE;
				offer(name, new Candidate(name, kind, group, show(type) + " " + name, null, 0));
			}
		}

		private void inPackage(PackageElement named) {
			for (Element type : named.getEnclosedElements()) {
				if (type instanceof TypeElement found && found.getModifiers().contains(Modifier.PUBLIC)
						&& matches(found.getSimpleName())) {
					String name = found.getSimpleName().toString();
					offer(name, new Candidate(name, kindOf(found), TYPE, packageOf(found), null, 0));
				}
			}
			String prefix = named.getQualifiedName() + ".";
			for (String type : baseTypes()) {
				if (!type.startsWith(prefix)) continue;
				int dot = type.indexOf('.', prefix.length());
				if (dot < 0) continue;
				String part = type.substring(prefix.length(), dot);
				if (matches(part)) offer(part, new Candidate(part, PACKAGE, TYPE, "package", null, 0));
			}
		}

		// ---- a name on its own ----

		private void names(Scope scope) {
			var taken = new java.util.HashSet<String>();
			for (Scope around = scope; around != null; around = around.getEnclosingScope()) {
				for (Element local : around.getLocalElements()) {
					if (!matches(local.getSimpleName())) continue;
					var kind = local.getKind();
					boolean variable = kind == ElementKind.LOCAL_VARIABLE || kind == ElementKind.PARAMETER
							|| kind == ElementKind.BINDING_VARIABLE || kind == ElementKind.EXCEPTION_PARAMETER
							|| kind == ElementKind.RESOURCE_VARIABLE;
					if (variable || local instanceof TypeElement type && type.getNestingKind() == NestingKind.LOCAL) {
						member(local, null, LOCAL);
					}
				}
				var enclosing = around.getEnclosingClass();
				if (enclosing == null) continue;
				for (Element member : elements.getAllMembers(enclosing)) {
					var kind = member.getKind();
					if (matches(member.getSimpleName()) && !isObject(member.getEnclosingElement())
							&& (kind.isField() || kind.isClass() || kind.isInterface() || kind == ElementKind.METHOD)) {
						member(member, null, OWN);
						if (member instanceof TypeElement) taken.add(member.getSimpleName().toString());
					}
				}
			}
			types(taken);
		}

		/** The imported classes, and then those of java.base once something is typed. */
		private void types(java.util.Set<String> taken) {
			var everywhere = new java.util.HashSet<String>();
			var positions = reading.trees().getSourcePositions();
			for (ImportTree line : reading.unit().getImports()) {
				// The helper's own import does not make a class known to a block of types alone.
				if (joined.toSource((int) positions.getStartPosition(reading.unit(), line)) < 0 || line.isStatic()) continue;
				String name = line.getQualifiedIdentifier().toString();
				if (line.isModule()) {
					everywhere.add(name);
				} else if (name.endsWith(".*")) {
					everywhere.add(name);
					var named = elements.getPackageElement(name.substring(0, name.length() - 2));
					if (named != null) imported(named.getEnclosedElements(), taken);
				} else {
					var type = elements.getTypeElement(name);
					if (type != null) imported(List.of(type), taken);
				}
			}
			if (typed.isEmpty()) return;
			// Loose code is run as a compact source file, which imports all of java.base.
			boolean loose = joined.currentIsLoose() || everywhere.contains("java.base");
			for (String qualified : baseTypes()) {
				int dot = qualified.lastIndexOf('.');
				String name = qualified.substring(dot + 1);
				String within = qualified.substring(0, dot);
				if (!matches(name) || taken.contains(name)) continue;
				boolean known = loose || within.equals("java.lang") || everywhere.contains(within + ".*");
				int group = within.equals("java.lang") || within.equals("java.util") ? COMMON_TYPE : TYPE;
				offer(qualified, new Candidate(name, CLASS, group, within, known ? null : qualified, 0));
			}
		}

		private void imported(List<? extends Element> found, java.util.Set<String> taken) {
			for (Element element : found) {
				if (!(element instanceof TypeElement type) || !matches(type.getSimpleName())
						|| !type.getModifiers().contains(Modifier.PUBLIC)) continue;
				String name = type.getSimpleName().toString();
				if (taken.add(name)) {
					offer(type.getQualifiedName().toString(),
							new Candidate(name, kindOf(type), COMMON_TYPE, packageOf(type), null, 0));
				}
			}
		}

		private List<String> baseTypes() {
			if (baseTypes == null) {
				var base = elements.getModuleElement("java.base");
				baseTypes = base.getDirectives().stream()
						.filter(directive -> directive instanceof javax.lang.model.element.ModuleElement.ExportsDirective exports
								&& exports.getTargetModules() == null)
						.map(directive -> ((javax.lang.model.element.ModuleElement.ExportsDirective) directive).getPackage())
						.flatMap(exported -> exported.getEnclosedElements().stream())
						.filter(type -> type.getModifiers().contains(Modifier.PUBLIC))
						.map(type -> ((TypeElement) type).getQualifiedName().toString())
						.sorted()
						.toList();
			}
			return baseTypes;
		}

		/** The note line an import of the current block goes before, or -1 when there is none. */
		private int importLine() {
			String note = joined.note();
			int block = joined.currentStart();
			int afterPackage = Splitter.afterPackage(note.substring(block));
			int first = joined.firstImport();
			// A comment above the first import stays above the new one.
			int at = first >= 0 ? Splitter.codeStart(note, first) : block;
			if (afterPackage > 0) {
				int end = note.indexOf('\n', block + afterPackage);
				// Code on the package line leaves no line of its own after it.
				if (end < 0 || !note.substring(block + afterPackage, end).isBlank()) return -1;
				if (first < 0) at = end + 1;
				else if (first < end) return -1;
			}
			return Documents.position(note, at).get(0);
		}

		// ---- how a type is written ----

		private static int kindOf(TypeElement type) {
			var kind = type.getKind();
			return kind == ElementKind.INTERFACE || kind == ElementKind.ANNOTATION_TYPE ? INTERFACE
					: kind == ElementKind.ENUM ? ENUM : CLASS;
		}

		/** The package of a type, or nothing for one of the note's own. */
		private String packageOf(TypeElement type) {
			return elements.getPackageOf(type).getQualifiedName().toString();
		}

		private String signature(ExecutableElement method, ExecutableType type) {
			var parameters = new ArrayList<String>();
			var names = method.getParameters();
			for (int index = 0; index < names.size(); index++) {
				String written = show(type.getParameterTypes().get(index));
				if (method.isVarArgs() && index == names.size() - 1) {
					written = written.substring(0, written.length() - 2) + "...";
				}
				String name = names.get(index).getSimpleName().toString();
				// A class file without parameter names gives `arg0`, which says nothing.
				parameters.add(name.equals("arg" + index) ? written : written + " " + name);
			}
			return show(type.getReturnType()) + " " + method.getSimpleName() + "(" + String.join(", ", parameters) + ")";
		}

		/** A type with simple names, as it is read in a popup. */
		private static String show(TypeMirror type) {
			if (type instanceof ArrayType array) return show(array.getComponentType()) + "[]";
			if (type instanceof WildcardType wildcard) {
				if (wildcard.getExtendsBound() != null) return "? extends " + show(wildcard.getExtendsBound());
				if (wildcard.getSuperBound() != null) return "? super " + show(wildcard.getSuperBound());
				return "?";
			}
			if (type instanceof TypeVariable variable) {
				String name = variable.asElement().getSimpleName().toString();
				// javac's own name for what a wildcard stands for.
				return name.isEmpty() || name.startsWith("<") ? "?" : name;
			}
			if (type instanceof DeclaredType declared) {
				String name = declared.asElement().getSimpleName().toString();
				if (declared.getTypeArguments().isEmpty()) return name;
				return declared.getTypeArguments().stream().map(Search::show)
						.collect(Collectors.joining(", ", name + "<", ">"));
			}
			return type.toString();
		}
	}
}
