/**
 * Notes of Java blocks that both the Run session and the editor helper are given. Every block runs,
 * so every block is harmless: no file is written, no network is used and no input is waited for.
 */

export type Verdict = 'accepts' | 'rejects';

export interface Block {
	code: string;
	/** What Run does with the block, after it ran the blocks above. */
	run: Verdict;
	/** Why the editor says the opposite. Without it the editor must say what Run says. */
	editorDiffers?: string;
}

export interface Note {
	name: string;
	blocks: Block[];
}

const ok = (code: string): Block => ({ code, run: 'accepts' });
const no = (code: string): Block => ({ code, run: 'rejects' });
const differs = (block: Block, why: string): Block => ({ ...block, editorDiffers: why });
const note = (name: string, ...blocks: Block[]): Note => ({ name, blocks });

// The documented exceptions. Each is either wanted by the design, or for Run to change.
const UNDEFINED_YET =
	'Design: the session keeps a declaration that uses a name not defined yet, and warns. The editor underlines the name, or a typo inside a method or class would never show.';
const AFTER_AN_ERROR =
	'Design: Run stops a block at its first error, so what follows does not exist in the session. The editor never runs code, and reads the blocks above as they are written.';
const DROPPED_MODIFIER =
	'Run should change: Java refuses this modifier here, and the session drops it without saying so.';
const UNWRITTEN_TYPE =
	'Design: a var of an anonymous class has a type that cannot be written, so the editor says nothing of its members, rather than mark what Run accepts.';
const PACKAGE_FILE =
	'Run should change: a block with a package line runs as the file block.java, which Java 22 and newer refuses because the folder does not match the package.';

export const notes: Note[] = [
	// Imports
	note('java.time needs an import', no('LocalDate day = LocalDate.of(2020, 1, 2);')),
	note('java.time with a full name', ok('var day = java.time.LocalDate.of(2020, 1, 2);')),
	note(
		'what the session imports by itself',
		ok(
			'List<String> names = new ArrayList<>();\nvar path = Path.of("a");\nvar word = Pattern.compile("a");\nvar big = BigInteger.TEN;\nPredicate<Integer> even = n -> n % 2 == 0;\nvar uri = URI.create("a");\nvar some = Stream.of(1);\nPreferences none = null;\nvar text = new StringReader("a");\nvar pool = ForkJoinPool.commonPool();',
		),
	),
	note('a class of java.util in a class alone', ok('class Shelf { List<String> books; }')),
	note('a class of a package of java.util', no('var count = new AtomicInteger();')),
	note('a charset needs an import', no('var charset = StandardCharsets.UTF_8;')),
	note('a class of another module', no('var log = Logger.getLogger("a");')),
	note(
		'an import carries to later blocks',
		ok('import java.time.*;'),
		ok('var day = LocalDate.of(2021, 1, 1);'),
	),
	note(
		'a module import',
		ok('import module java.base;'),
		ok('var day = LocalDate.of(2021, 1, 1);'),
	),
	note('a static import', ok('import static java.lang.Math.*;'), ok('var root = sqrt(4);')),
	note('an import of nothing', no('import java.nope.Thing;'), ok('var x = 1;')),
	note('two imports that give one name', ok('import java.sql.*;'), no('Date day = null;')),

	// var
	note('var takes the type of its value', no('var a = 1;\nvar b = a + 1;\nString s = b;')),
	note('var without a value', no('var a;')),
	note('var of null', no('var a = null;')),
	note('var of a lambda', no('var f = () -> 1;')),
	note('var of an array in braces', no('var a = {1, 2};')),
	note('var of two names', no('var a = 1, b = 2;')),
	note('var of itself', no('var a = a + 1;')),

	// Redeclaration
	note('a variable twice in one block', ok('int a = 1;\nint a = 2;')),
	note('a variable twice on one line', ok('int a = 1; int a = 2;')),
	note('a new type in one block', ok('int a = 1;\nString a = "x";\nString s = a;')),
	note(
		'a value used before the name gets a new type',
		ok('int a = 1;\nint b = a + 1;\na++;\nString a = "x";\nString s = a;'),
	),
	note('the old type after the new one', no('int a = 1;\nString a = "x";\nint b = a;')),
	note(
		'a method twice in one block',
		ok('int f() { return 1; }\nint x = f();\nString f() { return "a"; }\nString y = f();'),
	),
	note(
		'a class twice in one block',
		ok('class A { int x; }\nclass A { int y; }\nint v = new A().y;'),
	),
	note(
		'the old member of a class',
		no('class A { int x; }\nclass A { int y; }\nint v = new A().x;'),
	),
	note('twice inside a method', no('void f() { int a = 1; int a = 2; }')),
	note(
		'a new type in a later block',
		ok('int a = 1;'),
		ok('String a = "x";'),
		ok('String s = a;'),
	),
	note(
		'the old method used before the new one',
		ok('int f() { return 1; }'),
		ok('int x = f();\nString f() { return "a"; }\nString y = f();'),
	),
	note(
		'an overload in a later block',
		ok('int f(int a) { return a; }'),
		ok('int f(String a) { return 2; }\nint x = f(1) + f("a");'),
	),
	note(
		'a record twice',
		ok('record R(int a) {}'),
		ok('record R(String b) {}'),
		ok('String s = new R("x").b();'),
	),

	// Forward references
	note('a variable before it is declared', no('int b = a + 1;\nint a = 1;')),
	note('a variable set before it is declared', no('x = 1;\nint x;')),
	note('a method called before it is declared', no('f();\nvoid f() {}')),
	note('a value from a method declared below', no('int r = f();\nint f() { return 1; }')),
	note('a class used before it is declared', no('A a = new A();\nclass A {}')),
	note('a type argument declared below', no('List<B> list = null;\nclass B {}')),
	note('a lambda that calls a method below', no('Runnable r = () -> later();\nvoid later() {}')),
	note('a call in an if before the method', no('if (true) { f(); }\nvoid f() {}')),
	note(
		'a method that calls one below',
		ok('int a() { return b(); }\nint b() { return 1; }\nint r = a();'),
	),
	note(
		'a method that reads a variable below',
		ok('int f() { return later; }\nint later = 2;\nint r = f();'),
	),
	note(
		'a method that calls one below a name declared again',
		ok('void a() { b(); }\nint x = 1;\nint x = 2;\nvoid b() {}\na();'),
	),
	note('a class that extends one below', ok('class A extends B {}\nclass B {}\nA a = new A();')),
	note(
		'a method that calls one of a later block',
		differs(ok('int a() { return b(); }'), UNDEFINED_YET),
		ok('int b() { return 1; }'),
		ok('int r = a();'),
	),
	note(
		'a method that calls one never declared',
		differs(ok('void a() { missing(); }'), UNDEFINED_YET),
	),
	note(
		'a class that names a type never declared',
		differs(ok('class A { Missing m; }'), UNDEFINED_YET),
	),
	note(
		'a sealed type of a later class',
		differs(ok('sealed interface S permits A {}'), UNDEFINED_YET),
		ok('record A() implements S {}'),
	),
	note('a statement with a name never declared', no('int x = missing;')),

	// Semicolons
	note('the last declaration without one', ok('int a = 1')),
	note('the last var without one', ok('int a = 1;\nvar b = a')),
	note('the last import without one', ok('import java.time.*')),
	note('the last lambda without one', ok('Runnable r = () -> {}')),
	note('the last array without one', ok('int[] a = {1, 2}')),
	note('the last call without one', ok('int a = 1;\nSystem.out.println(a)')),
	note('one left out in an earlier block', ok('var a = 1'), ok('int b = a;')),
	note('one left out between two lines', no('int a = 1\nint b = 2')),
	note('one left out on one line', no('int a = 1 int b = 2;')),
	note('one left out inside a method', no('void f() {\n  int a = 1\n}')),
	note('one left out inside a class', no('class A {\n  int a = 1\n}')),

	// Bare expressions
	note('a value alone', ok('1 + 2'), ok('int a = 3;\na'), ok('"abc";')),
	note('a comparison alone', ok('int x = 1;\nx == 1;')),

	// Checked exceptions
	note('a checked call in a statement', ok('Thread.sleep(1);')),
	note('a checked call in braces', ok('if (true) { Thread.sleep(1); }')),
	note('a checked call in a value', ok('var s = Files.readString(Path.of("no-such-file"));')),
	note('a checked throw', ok('throw new Exception("x");')),
	note('a checked call in a method', no('void f() { Thread.sleep(1); }')),
	note('a checked call in a lambda', no('Runnable r = () -> Thread.sleep(1);')),
	note('a checked call in a static block', no('class A { static { Thread.sleep(1); } }')),
	note(
		'a method that declares it',
		ok('void f() throws Exception { Thread.sleep(1); }'),
		ok('f();'),
	),
	note('a catch of what is never thrown', no('try { int a = 1; } catch (IOException e) {}')),

	// Modifiers
	note('a final variable is assigned', ok('final int a = 1;\na = 2;')),
	note('a final variable of an earlier block', ok('final int a = 1;'), ok('a = 2;')),
	note('a final local in a method', no('void f() { final int a = 1; a = 2; }')),
	note('a final field', no('class A { final int a = 1; void f() { a = 2; } }')),
	note('a final class', ok('final class A {}'), no('class B extends A {}')),
	note(
		'static on what is outside a class',
		ok('static int a = 1;\nstatic int f() { return a; }\nstatic class A {}'),
	),
	note(
		'public and private on what is outside a class',
		ok('public int a = 1;\nprivate int b = a;\nprotected void h() {}\nprivate class C {}'),
	),
	note('two public classes', ok('public class A {}\npublic class B {}')),
	note('an abstract class is made', no('abstract class A {}\nA a = new A();')),
	note('an abstract method in a class', no('class A { abstract void f(); }')),
	note(
		'abstract on a method outside a class',
		differs(ok('abstract void f();'), DROPPED_MODIFIER),
	),
	note('abstract on a variable', differs(ok('abstract int a = 1;'), DROPPED_MODIFIER)),
	note('synchronized on a variable', differs(ok('synchronized int a = 1;'), DROPPED_MODIFIER)),
	note('synchronized on a method outside a class', no('synchronized void f() {}')),
	note('synchronized on a method in a class', ok('class A { synchronized void f() {} }')),
	note('native on a method outside a class', no('native void f();')),
	note('default on a method outside a class', no('default void f() {}')),
	note(
		'a method outside a class named like one of Object',
		no('boolean equals(int a) { return true; }'),
	),
	note('another such method', no('String toString(int r) { return "x"; }')),
	note('the same name inside a class', ok('class A { boolean equals(int a) { return true; } }')),
	note(
		'a private member of an earlier class',
		ok('class A { private int x = 1; }'),
		no('int y = new A().x;'),
	),
	note(
		'a private member from another class',
		no('class A { private int x; }\nclass B { int y = new A().x; }'),
	),
	note('a private method', ok('class A { private static void f() {} }'), no('A.f();')),
	note(
		'a private constructor',
		ok('class A { private A() {} static A make() { return new A(); } }'),
		ok('var a = A.make();'),
		no('var b = new A();'),
	),
	note(
		'a private class inside a class',
		ok('class A { private static class B {} }'),
		no('A.B b = null;'),
	),
	note(
		'a private member of an anonymous class',
		differs(no('var o = new Object() { private int n = 1; };\nint t = o.n;'), UNWRITTEN_TYPE),
	),
	note(
		'a member an anonymous class does not have',
		differs(no('var o = new Object() { int n = 1; };\nint t = o.missing;'), UNWRITTEN_TYPE),
	),
	note(
		'a private member used inside its class',
		ok('class A { private int x; class C { int y = x; } int get() { return new A().x; } }'),
	),
	note(
		'a member of a private class, through var',
		ok('class A { private record R(int x) {} static R make() { return new R(1); } }'),
		ok('var r = A.make();'),
		no('int x = r.x();'),
	),

	// Package lines
	note(
		'a class in a package',
		differs(
			no('package demo;\nclass Main { public static void main(String[] a) {} }'),
			PACKAGE_FILE,
		),
	),
	note('loose code in a package', no('package demo;\nint x = 1;')),
	note('a compact main in a package', no('package demo;\nvoid main() {}')),
	note(
		'a package block cannot use an earlier one',
		ok('int a = 1;'),
		no('package demo;\nclass Main { int f() { return a; } }'),
	),
	note(
		'a later block cannot use a package block',
		differs(
			no('package demo;\nclass Main { public static void main(String[] a) {} }'),
			PACKAGE_FILE,
		),
		no('var m = new Main();'),
	),

	// Records, enums, interfaces, sealed types
	note(
		'a record',
		ok(
			'record P(int x, int y) {\n  public P { if (x < 0) throw new IllegalArgumentException(); }\n  int sum() { return x + y; }\n}',
		),
		ok('var p = new P(1, 2);\nint s = p.sum() + p.x();'),
		no('p.x = 3;'),
	),
	note('a compact constructor without public', no('record P(int x) {\n  P { x = x + 1; }\n}')),
	note(
		'a canonical constructor without public',
		no('record P(int x) { P(int x) { this.x = x; } }'),
	),
	note('a private record with a compact constructor', no('private record P(int x) { P {} }')),
	note('another constructor of a record', ok('record P(int x) { P() { this(1); } }')),
	note('a record inside a class', ok('class A { record P(int x) { P {} } }')),
	note(
		'a record pattern',
		ok(
			'record P(int x, int y) {}\nObject o = new P(1, 2);\nif (o instanceof P(var a, var b)) { int c = a + b; }',
		),
	),
	note(
		'an enum',
		ok('enum C { RED, GREEN }'),
		ok('C c = C.RED;\nint n = switch (c) { case RED -> 1; case GREEN -> 2; };'),
		no('int m = switch (c) { case RED -> 1; };'),
	),
	note(
		'an interface',
		ok('interface Shape { double area(); default String name() { return "s"; } }'),
		ok(
			'class Square implements Shape { public double area() { return 1; } }\nShape s = new Square();',
		),
		no('class Bad implements Shape { double area() { return 1; } }'),
	),
	note(
		'an interface that is not implemented',
		no('interface I { void f(); }\nclass A implements I {}'),
	),
	note(
		'a sealed type with permits',
		ok('sealed interface S permits A {}\nfinal class A implements S {}'),
	),
	note('a sealed type without permits', no('sealed interface S {}\nrecord A() implements S {}')),
	note('a sealed class without permits', no('sealed class S {}\nfinal class A extends S {}')),
	note(
		'a sealed type inside a class',
		ok('class O { sealed interface S {} record A() implements S {} }'),
	),

	// Generics
	note(
		'a generic class',
		ok('class Box<T> { T value; Box(T v) { value = v; } T get() { return value; } }'),
		ok('var b = new Box<>("a");\nString s = b.get();'),
		no('Integer i = b.get();'),
	),
	note(
		'a generic method',
		ok('<T extends Comparable<T>> T max(T a, T b) { return a.compareTo(b) > 0 ? a : b; }'),
		ok('int m = max(1, 2);'),
		no('var o = max(new Object(), new Object());'),
	),
	note('a primitive as a type argument', no('List<int> numbers = null;')),

	// return, break, yield
	note('return alone', no('return;')),
	note('return alone in an if', no('if (true) return;')),
	note('return with a value', ok('int a = 1;\nreturn a;')),
	note('return with a value in an if', ok('int a = 1;\nif (a > 0) return "a";\nint b = 2;')),
	note('return in a loop', ok('for (;;) { return 1; }')),
	note('break alone', no('break;')),
	note('yield alone', no('yield 1;')),
	note('a loop that never ends', ok('int i = 0;\nif (i > 0) while (true) {}')),
	note('code after return in a method', no('void f() { return; int a = 1; }')),
	note('a method without its return', no('int f() { }')),

	// this and super
	note('this outside a class', no('var a = this;')),
	note(
		'this in a method outside a class',
		no('void f() { System.out.println(this.toString()); }'),
	),
	note('super outside a class', no('System.out.println(super.toString());')),
	note('a method of Object outside a class', no('int h = hashCode();')),
	note('this in a class', ok('class A { int x; A() { this.x = 1; } }')),

	// Text blocks
	note('a text block', ok('var s = """\n    a "b"\n    """;\nint n = s.length();')),
	note('a text block on one line', no('var s = """a""";')),
	note('code inside a text block', ok('var s = """\n  { int x = ;\n  """;\nString t = s;')),

	// switch
	note(
		'a switch statement',
		ok(
			'int d = 2;\nswitch (d) {\n  case 1 -> System.out.println("a");\n  default -> System.out.println("b");\n}',
		),
	),
	note('an old switch', ok('int d = 1;\nswitch (d) { case 1: break; default: break; }')),
	note(
		'a switch with a pattern',
		ok(
			'Object o = 1;\nString s = switch (o) {\n  case Integer i when i > 0 -> "p";\n  case String t -> t;\n  default -> "d";\n};',
		),
	),
	note('a switch without default', no('int d = 2;\nString s = switch (d) { case 1 -> "a"; };')),
	note(
		'a switch that gives a value, alone',
		ok('int d = 2;\nswitch (d) { case 1 -> "a"; default -> "b"; }'),
	),
	note(
		'a switch that gives a value, then more',
		ok('var d = 1;\nswitch (d) { case 1 -> 5; default -> { yield 6; } }\nint z = d;'),
	),

	// Lambdas and anonymous classes
	note(
		'lambdas and method references',
		ok(
			'Function<Integer, Integer> f = x -> x + 1;\nBiFunction<Integer, Integer, Integer> g = Math::max;\nint y = f.apply(1);',
		),
	),
	note(
		'a lambda reads a changed variable',
		ok('int a = 1;\na = 2;\nRunnable r = () -> System.out.println(a);'),
	),
	note(
		'a lambda reads a changed local',
		no('void f() { int a = 1; a = 2; Runnable r = () -> System.out.println(a); }'),
	),
	note(
		'an anonymous class keeps its members',
		ok(
			'var o = new Object() { int n = 1; int twice() { return n * 2; } };\nint t = o.twice();',
		),
		ok('int u = o.n;'),
	),
	note(
		'an anonymous class of an interface',
		ok('var r = new Runnable() { public void run() {} int extra = 1; };'),
		ok('r.run();\nint e = r.extra;'),
	),
	note(
		'a comparator',
		ok(
			'var order = new Comparator<String>() { public int compare(String a, String b) { return 0; } };',
		),
		ok('var names = new ArrayList<>(List.of("a"));\nnames.sort(order);'),
	),

	// Printing and input
	note('IO.println', ok('IO.println("hi");')),
	note('println without IO', no('println("hi");')),
	note('IO.readln in a method', ok('void ask() { var name = IO.readln("?"); IO.print(name); }')),
	note(
		'System.in',
		ok(
			'var in = new Scanner(System.in);\nvar lines = new BufferedReader(new InputStreamReader(System.in));',
		),
		ok('int waiting = System.in.available();'),
	),

	// main
	note(
		'a classic main',
		ok('class Main { public static void main(String[] args) { System.out.println("m"); } }'),
	),
	note('a compact main', ok('int n = 1;\nvoid main() { IO.println(n); }')),

	// An earlier block with an error
	note(
		'what follows an error of an earlier block',
		no('int a = 1;\nint b = "x";\nint c = 3;'),
		ok('int d = a;'),
		differs(no('int e = b;'), AFTER_AN_ERROR),
		differs(no('int f = c;'), AFTER_AN_ERROR),
	),
	note('an earlier block with a syntax error', no('int a = 1;\nint b = ;'), ok('int d = a;')),
];
