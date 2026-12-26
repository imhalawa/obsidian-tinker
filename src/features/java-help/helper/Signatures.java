import com.sun.source.tree.ExpressionTree;
import com.sun.source.tree.IdentifierTree;
import com.sun.source.tree.ImportTree;
import com.sun.source.tree.MemberSelectTree;
import com.sun.source.tree.MethodInvocationTree;
import com.sun.source.tree.NewClassTree;
import com.sun.source.tree.ParameterizedTypeTree;
import com.sun.source.tree.Scope;
import com.sun.source.util.TreePath;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import javax.lang.model.element.Element;
import javax.lang.model.element.ElementKind;
import javax.lang.model.element.ExecutableElement;
import javax.lang.model.element.Modifier;
import javax.lang.model.element.TypeElement;
import javax.lang.model.type.ArrayType;
import javax.lang.model.type.DeclaredType;
import javax.lang.model.type.ExecutableType;
import javax.lang.model.type.TypeKind;
import javax.lang.model.type.TypeMirror;
import javax.lang.model.type.TypeVariable;

/**
 * The methods a call around a place in the current block can mean, and which argument is being
 * written. The argument there is replaced by a marker, the note is joined as for errors, and javac
 * says what is called. Nothing runs.
 */
final class Signatures {
	/** The offsets of one parameter in its label. */
	record Range(int from, int to) {}

	/** `doc` is the first sentence about the method, or empty. */
	record Signature(String label, List<Range> parameters, String doc) {}

	/** `active` is the signature that fits best, and `parameter` the index of the argument in it. */
	record Found(List<Signature> signatures, int active, int parameter) {}

	private static final int LIMIT = 20;

	private record Open(char bracket, int at, List<Integer> commas) {}

	/** A call in one reading of the note. `path` is the call, and the marker is its argument `argument`. */
	private record Call(Splitter.Reading reading, TreePath path, List<? extends ExpressionTree> arguments,
			int argument) {}

	static Found find(String note, List<Integer> starts, int offset, Docs docs) {
		int block = starts.get(starts.size() - 1);
		if (offset < block || offset > note.length()) return null;
		var open = openBrackets(note.substring(0, offset), block);
		for (int index = open.size() - 1; index >= 0; index--) {
			var bracket = open.get(index);
			// Inside the body of a lambda or of a class the outer call is not what is being written.
			if (bracket.bracket() == '{') break;
			if (bracket.bracket() != '(') continue;
			// The last comma may stand between type arguments, so the ones before it are tried too.
			for (int comma = bracket.commas().size() - 1; comma >= -1; comma--) {
				int from = (comma < 0 ? bracket.at() : bracket.commas().get(comma)) + 1;
				var call = call(note, starts, from, offset);
				// Brackets that only group, or that belong to an `if` or a declaration, call nothing.
				if (call != null) return found(call, docs);
			}
		}
		return null;
	}

	private static List<Open> openBrackets(String code, int from) {
		var open = new ArrayList<Open>();
		Code.walk(code, from, (at, next) -> {
			if (next == '(' || next == '[' || next == '{') {
				open.add(new Open(next, at, new ArrayList<>()));
			} else if ((next == ')' || next == ']' || next == '}') && !open.isEmpty()) {
				open.remove(open.size() - 1);
			} else if (next == ',' && !open.isEmpty()) {
				open.get(open.size() - 1).commas().add(at);
			}
			return true;
		});
		return open;
	}

	/** Where the argument that starts at `from` ends, or -1 when its call is not closed. */
	private static int argumentEnd(String note, int from, int cursor) {
		var end = new int[] {-1};
		var depth = new int[1];
		Code.walk(note, from, (at, next) -> {
			if (next == '(' || next == '[' || next == '{') {
				depth[0]++;
			} else if (next == ')' || next == ']' || next == '}') {
				if (depth[0] == 0) {
					if (next == ')') end[0] = at;
					return false;
				}
				depth[0]--;
			} else if (depth[0] == 0 && next == ',' && at >= cursor) {
				end[0] = at;
				return false;
			} else if (depth[0] == 0 && next == ';') {
				return false;
			}
			return true;
		});
		return end[0];
	}

	private static Call call(String note, List<Integer> starts, int from, int cursor) {
		String before = note.substring(0, from) + Completion.MARK;
		int end = argumentEnd(note, from, cursor);
		var call = end < 0 ? null : read(before + note.substring(end), starts);
		// Unfinished code may only be readable when what follows the argument is left out.
		return call != null ? call
				: read(before + Completion.closers(note.substring(starts.get(starts.size() - 1), from)), starts);
	}

	private static Call read(String marked, List<Integer> starts) {
		var reading = Joiner.analyze(Joiner.join(marked, starts));
		var marker = Completion.marker(reading);
		if (marker == null) return null;
		var parent = marker.getParentPath();
		List<? extends ExpressionTree> arguments = switch (parent.getLeaf()) {
			case MethodInvocationTree invocation -> invocation.getArguments();
			case NewClassTree created -> created.getArguments();
			default -> List.of();
		};
		int argument = arguments.indexOf(marker.getLeaf());
		return argument < 0 ? null : new Call(reading, parent, arguments, argument);
	}

	// ---- what is called ----

	/** The methods the call can mean, and the type they are seen through, or null without one. */
	private record Candidates(List<ExecutableElement> methods, DeclaredType in) {
		static final Candidates NONE = new Candidates(List.of(), null);
	}

	private static Candidates candidates(Call call) {
		var trees = call.reading().trees();
		var scope = trees.getScope(call.path());
		if (call.path().getLeaf() instanceof NewClassTree created) return constructors(call, created, scope);
		var select = ((MethodInvocationTree) call.path().getLeaf()).getMethodSelect();
		var selected = new TreePath(call.path(), select);
		if (select instanceof MemberSelectTree member) {
			var before = new TreePath(selected, member.getExpression());
			var element = trees.getElement(before);
			TypeMirror type = trees.getTypeMirror(before);
			while (type instanceof TypeVariable variable) type = variable.getUpperBound();
			if (!(type instanceof DeclaredType declared) || type.getKind() != TypeKind.DECLARED) return Candidates.NONE;
			boolean ofType = element != null && (element.getKind().isClass() || element.getKind().isInterface());
			var methods = methods(call, (TypeElement) declared.asElement(), member.getIdentifier().toString()).stream()
					.filter(method -> !ofType || method.getModifiers().contains(Modifier.STATIC))
					.filter(method -> trees.isAccessible(scope, method, declared))
					.toList();
			return new Candidates(methods, ofType ? null : declared);
		}
		if (!(select instanceof IdentifierTree named)) return Candidates.NONE;
		String name = named.getName().toString();
		if (name.equals("this") || name.equals("super")) return chained(scope, name);
		for (Scope around = scope; around != null; around = around.getEnclosingScope()) {
			var enclosing = around.getEnclosingClass();
			if (enclosing == null) continue;
			var methods = methods(call, enclosing, name);
			if (!methods.isEmpty()) return new Candidates(methods, null);
		}
		return new Candidates(imported(call, name), null);
	}

	private static List<ExecutableElement> methods(Call call, TypeElement type, String name) {
		return call.reading().task().getElements().getAllMembers(type).stream()
				.filter(member -> member.getKind() == ElementKind.METHOD && member.getSimpleName().contentEquals(name))
				.map(member -> (ExecutableElement) member)
				.toList();
	}

	private static List<ExecutableElement> constructorsOf(Element type) {
		return type.getEnclosedElements().stream()
				.filter(member -> member.getKind() == ElementKind.CONSTRUCTOR)
				.map(member -> (ExecutableElement) member)
				.toList();
	}

	/** What `this(` and `super(` call. */
	private static Candidates chained(Scope scope, String name) {
		var type = scope.getEnclosingClass();
		if (type != null && name.equals("super")) {
			type = type.getSuperclass() instanceof DeclaredType above ? (TypeElement) above.asElement() : null;
		}
		return type == null ? Candidates.NONE : new Candidates(constructorsOf(type), null);
	}

	/** The static methods of this name that an `import static` line brings in. */
	private static List<ExecutableElement> imported(Call call, String name) {
		var methods = new ArrayList<ExecutableElement>();
		for (ImportTree line : call.reading().unit().getImports()) {
			if (!line.isStatic() || !(line.getQualifiedIdentifier() instanceof MemberSelectTree select)
					|| !select.getIdentifier().contentEquals(name) && !select.getIdentifier().contentEquals("*")) continue;
			var type = call.reading().task().getElements().getTypeElement(select.getExpression().toString());
			if (type == null) continue;
			methods(call, type, name).stream()
					.filter(method -> method.getModifiers().contains(Modifier.STATIC))
					.forEach(methods::add);
		}
		return methods;
	}

	private static Candidates constructors(Call call, NewClassTree created, Scope scope) {
		var trees = call.reading().trees();
		var named = created.getIdentifier();
		var path = new TreePath(call.path(), named);
		boolean diamond = false;
		if (named instanceof ParameterizedTypeTree generic) {
			diamond = generic.getTypeArguments().isEmpty();
			path = new TreePath(path, generic.getType());
		}
		var element = trees.getElement(path);
		if (!(element instanceof TypeElement type)) return Candidates.NONE;
		// A diamond has no arguments to fill in yet, so the class's own letters are shown.
		var written = diamond ? type.asType() : trees.getTypeMirror(new TreePath(call.path(), named));
		if (!(written instanceof DeclaredType declared) || written.getKind() != TypeKind.DECLARED) return Candidates.NONE;
		var methods = constructorsOf(type).stream()
				.filter(constructor -> trees.isAccessible(scope, constructor, declared))
				.toList();
		return new Candidates(methods, declared);
	}

	// ---- how they are shown ----

	private record Overload(ExecutableElement method, ExecutableType type, Signature signature) {}

	private static Found found(Call call, Docs docs) {
		var candidates = candidates(call);
		// Those with fewer parameters first, and otherwise in the order they are declared.
		var overloads = candidates.methods().stream()
				.sorted(Comparator.comparingInt(method -> method.getParameters().size()))
				.limit(LIMIT)
				.map(method -> overload(call, method, candidates.in(), docs))
				.toList();
		if (overloads.isEmpty()) return null;
		int best = 0;
		for (int index = 1; index < overloads.size(); index++) {
			if (score(call, overloads.get(index)) > score(call, overloads.get(best))) best = index;
		}
		var method = overloads.get(best).method();
		int count = method.getParameters().size();
		int parameter = method.isVarArgs() && call.argument() >= count ? count - 1 : call.argument();
		return new Found(overloads.stream().map(Overload::signature).toList(), best, parameter);
	}

	private static Overload overload(Call call, ExecutableElement method, DeclaredType in, Docs docs) {
		TypeMirror type = method.asType();
		if (in != null) {
			try {
				type = call.reading().task().getTypes().asMemberOf(in, method);
			} catch (IllegalArgumentException notThrough) {
				// The declared type is then the best there is.
			}
		}
		var signature = (ExecutableType) type;
		var doc = docs.of(call.reading(), method);
		var label = new StringBuilder(method.getKind() == ElementKind.CONSTRUCTOR
				? method.getEnclosingElement().getSimpleName().toString()
				: Written.type(signature.getReturnType()) + " " + method.getSimpleName()).append('(');
		var ranges = new ArrayList<Range>();
		for (String parameter : Written.parameters(method, signature, doc.parameters())) {
			if (!ranges.isEmpty()) label.append(", ");
			ranges.add(new Range(label.length(), label.length() + parameter.length()));
			label.append(parameter);
		}
		label.append(')');
		return new Overload(method, signature, new Signature(label.toString(), ranges, doc.summary()));
	}

	/**
	 * How well an overload fits: first whether it has room for the argument being written, then how
	 * the other arguments match, an exact type counting more than one that only converts.
	 */
	private static int score(Call call, Overload overload) {
		int argument = call.argument();
		var types = call.reading().task().getTypes();
		var parameters = overload.type().getParameterTypes();
		int count = parameters.size();
		boolean varargs = overload.method().isVarArgs();
		int room = count > argument || varargs ? 2 : count == 0 && argument == 0 ? 1 : 0;
		int matched = 0;
		for (int index = 0; index < call.arguments().size(); index++) {
			// The one being written is the marker here.
			if (index == argument) continue;
			var given = call.reading().trees().getTypeMirror(new TreePath(call.path(), call.arguments().get(index)));
			if (given == null || given.getKind() == TypeKind.ERROR) continue;
			TypeMirror wanted = index < count ? parameters.get(index) : null;
			if (varargs && index >= count - 1) wanted = ((ArrayType) parameters.get(count - 1)).getComponentType();
			if (wanted == null) continue;
			matched += types.isSameType(given, wanted) ? 2 : types.isAssignable(given, wanted) ? 1 : -2;
		}
		// Room counts for more than any match, so it decides first.
		return room * 1000 + matched;
	}
}
