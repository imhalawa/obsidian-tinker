import java.util.ArrayList;
import java.util.List;
import java.util.stream.Collectors;
import javax.lang.model.element.ExecutableElement;
import javax.lang.model.type.ArrayType;
import javax.lang.model.type.DeclaredType;
import javax.lang.model.type.ExecutableType;
import javax.lang.model.type.TypeMirror;
import javax.lang.model.type.TypeVariable;
import javax.lang.model.type.WildcardType;

/** How types and signatures are written for a person: with simple names, as they are read in a popup. */
final class Written {
	static String type(TypeMirror type) {
		if (type instanceof ArrayType array) return type(array.getComponentType()) + "[]";
		if (type instanceof WildcardType wildcard) {
			if (wildcard.getExtendsBound() != null) return "? extends " + type(wildcard.getExtendsBound());
			if (wildcard.getSuperBound() != null) return "? super " + type(wildcard.getSuperBound());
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
			return declared.getTypeArguments().stream().map(Written::type)
					.collect(Collectors.joining(", ", name + "<", ">"));
		}
		return type.toString();
	}

	/** Each parameter with its type and name. `names` holds one for each, or is null when none are known. */
	static List<String> parameters(ExecutableElement method, ExecutableType type, List<String> names) {
		var written = new ArrayList<String>();
		var own = method.getParameters();
		for (int index = 0; index < own.size(); index++) {
			String parameter = type(type.getParameterTypes().get(index));
			if (method.isVarArgs() && index == own.size() - 1) {
				parameter = parameter.substring(0, parameter.length() - 2) + "...";
			}
			String name = names != null ? names.get(index) : own.get(index).getSimpleName().toString();
			// A class file without parameter names gives `arg0`, which says nothing.
			written.add(name.equals("arg" + index) ? parameter : parameter + " " + name);
		}
		return written;
	}

	static String method(ExecutableElement method, ExecutableType type) {
		return type(type.getReturnType()) + " " + method.getSimpleName()
				+ "(" + String.join(", ", parameters(method, type, null)) + ")";
	}
}
