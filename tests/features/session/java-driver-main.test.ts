import { describe, expect, it } from 'vitest';
import {
	doneOf,
	errorsOf,
	outOf,
	plainValuesOf,
	runWithInput,
	useJavaDrivers,
} from '../../support/java-driver';

const startReady = useJavaDrivers();

const HELLO = [
	'public class Hello {',
	'    public static void main(String[] args) {',
	'        System.out.println("Hello, " + args.length + " args");',
	'    }',
	'}',
].join('\n');

describe('Java driver: a program with main', () => {
	it('runs main of a class after defining it', async () => {
		const driver = await startReady();
		const messages = await driver.run(HELLO);
		expect(outOf(messages)).toBe('Hello, 0 args\n');
		expect(errorsOf(messages)).toEqual([]);
		expect(doneOf(messages)).toEqual([expect.objectContaining({ ok: true, n: 1 })]);
	});

	it('runs main of a class that is not public', async () => {
		const driver = await startReady();
		const messages = await driver.run(HELLO.replace('public class', 'class'));
		expect(outOf(messages)).toBe('Hello, 0 args\n');
	});

	it('runs a main that takes String varargs or a final parameter', async () => {
		const driver = await startReady();
		const varargs = await driver.run(
			'class A { public static void main(String... args) { System.out.println("varargs"); } }',
		);
		expect(outOf(varargs)).toBe('varargs\n');
		const final = await driver.run(
			'class B { public static void main(final String[] args) { System.out.println("final"); } }',
		);
		expect(outOf(final)).toBe('final\n');
	});

	it('runs main of a record, an enum and an interface', async () => {
		const driver = await startReady();
		const record = await driver.run(
			'record R(int a) { public static void main(String[] args) { System.out.println(new R(4)); } }',
		);
		expect(outOf(record)).toBe('R[a=4]\n');
		const enumeration = await driver.run(
			'enum E { ONE; public static void main(String[] args) { System.out.println(ONE); } }',
		);
		expect(outOf(enumeration)).toBe('ONE\n');
		const face = await driver.run(
			'interface I { static void main(String[] args) { System.out.println("interface"); } }',
		);
		expect(outOf(face)).toBe('interface\n');
	});

	it('runs main after helper classes, interfaces and imports in the same block', async () => {
		const driver = await startReady();
		const messages = await driver.run(
			[
				'import java.time.DayOfWeek;',
				'record Point(int x, int y) {}',
				'interface Shape { double area(); }',
				'class Square implements Shape {',
				'    public double area() { return 4; }',
				'}',
				'public class App {',
				'    public static void main(String[] args) {',
				'        System.out.println(new Point(1, 2) + " " + new Square().area() + " " + DayOfWeek.MONDAY);',
				'    }',
				'}',
			].join('\n'),
		);
		expect(outOf(messages)).toBe('Point[x=1, y=2] 4.0 MONDAY\n');
		expect(errorsOf(messages)).toEqual([]);
	});

	it('keeps the definitions for the next block', async () => {
		const driver = await startReady();
		await driver.run(HELLO);
		const messages = await driver.run('Hello.main(new String[] { "a", "b" });');
		expect(outOf(messages)).toBe('Hello, 2 args\n');
	});

	it('runs main again when the block runs again', async () => {
		const driver = await startReady();
		await driver.run(HELLO);
		const messages = await driver.run(HELLO.replace('Hello, ', 'Again, '));
		expect(outOf(messages)).toBe('Again, 0 args\n');
		expect(doneOf(messages)).toEqual([expect.objectContaining({ ok: true, n: 2 })]);
	});

	it('shows no value for the call of main', async () => {
		const driver = await startReady();
		const messages = await driver.run(HELLO);
		expect(plainValuesOf(messages)).toEqual([]);
	});

	it('does not run main of a class that is not the last class', async () => {
		const driver = await startReady();
		const messages = await driver.run(
			'class App { public static void main(String[] args) { System.out.println("ran"); } }\nclass Other {}',
		);
		expect(outOf(messages)).toBe('');
		expect(errorsOf(messages)).toEqual([]);
		expect(outOf(await driver.run('App.main(null);'))).toBe('ran\n');
	});

	it('does not run main when the block has a statement besides declarations', async () => {
		const driver = await startReady();
		for (const extra of ['int x = 1;', 'System.out.println("extra");', '1 + 1']) {
			const messages = await driver.run(`${HELLO}\n${extra}`);
			expect(outOf(messages)).not.toContain('Hello, ');
		}
	});

	it('does not run a main that is not static or has other parameters', async () => {
		const driver = await startReady();
		const instance = await driver.run(
			'class A { public void main(String[] args) { System.out.println("no"); } }',
		);
		const other = await driver.run(
			'class B { public static void main(String arg) { System.out.println("no"); } }',
		);
		const nested = await driver.run(
			'class C { static class D { public static void main(String[] a) { System.out.println("no"); } } }',
		);
		expect([outOf(instance), outOf(other), outOf(nested)]).toEqual(['', '', '']);
	});

	it('does not take a static helper before main as the static of main', async () => {
		const driver = await startReady();
		const messages = await driver.run(
			'class A { static void helper() {} public void main(String[] args) { System.out.println("no"); } }',
		);
		expect(outOf(messages)).toBe('');
		expect(errorsOf(messages)).toEqual([]);
		expect(doneOf(messages)).toEqual([expect.objectContaining({ ok: true })]);
	});

	it('runs a main with an annotation that has parentheses on its parameter', async () => {
		const driver = await startReady();
		const messages = await driver.run(
			'class A { public static void main(@SuppressWarnings("unused") String[] args) { System.out.println("annotated"); } }',
		);
		expect(outOf(messages)).toBe('annotated\n');
	});

	it('only defines a class whose main is private or not public', async () => {
		const driver = await startReady();
		const hidden = await driver.run(
			'class A { private static void main(String[] args) { System.out.println("no"); } }',
		);
		const packaged = await driver.run(
			'class B { static void main(String[] args) { System.out.println("no"); } }',
		);
		for (const messages of [hidden, packaged]) {
			expect(outOf(messages)).toBe('');
			expect(errorsOf(messages)).toEqual([]);
			expect(doneOf(messages)).toEqual([expect.objectContaining({ ok: true })]);
		}
	});

	it('does not take main from a comment or a string', async () => {
		const driver = await startReady();
		const messages = await driver.run(
			[
				'class Notes {',
				'    // public static void main(String[] args) { System.out.println("comment"); }',
				'    static String text = "public static void main(String[] args) {}";',
				'}',
			].join('\n'),
		);
		expect(outOf(messages)).toBe('');
		expect(errorsOf(messages)).toEqual([]);
	});

	it('does not run anything for a block that has no main', async () => {
		const driver = await startReady();
		const messages = await driver.run(
			'class Plain { static void go() { System.out.println("go"); } }',
		);
		expect(outOf(messages)).toBe('');
		expect(doneOf(messages)).toEqual([expect.objectContaining({ ok: true })]);
	});
});

describe('Java driver: a loose main', () => {
	it('runs void main() after defining it', async () => {
		const driver = await startReady();
		const messages = await driver.run('void main() {\n    System.out.println("loose");\n}');
		expect(outOf(messages)).toBe('loose\n');
		expect(doneOf(messages)).toEqual([expect.objectContaining({ ok: true, n: 1 })]);
	});

	it('runs void main(String[] args) with no arguments', async () => {
		const driver = await startReady();
		const messages = await driver.run(
			'void main(String[] args) { System.out.println("args " + args.length); }',
		);
		expect(outOf(messages)).toBe('args 0\n');
	});

	it('runs a loose main with the helper methods and classes of the block', async () => {
		const driver = await startReady();
		const messages = await driver.run(
			[
				'record Pair(String a, int b) {}',
				'String show(Pair p) { return p.a() + "=" + p.b(); }',
				'void main() {',
				'    System.out.println(show(new Pair("x", 1)));',
				'}',
			].join('\n'),
		);
		expect(outOf(messages)).toBe('x=1\n');
	});

	it('runs a loose main that calls a method defined later in the block', async () => {
		const driver = await startReady();
		const messages = await driver.run(
			'void main() { System.out.println(later()); }\nString later() { return "late"; }',
		);
		expect(outOf(messages, 'stdout')).toBe('late\n');
		expect(outOf(messages, 'stderr')).toBe('');
		expect(errorsOf(messages)).toEqual([]);
	});

	it('does not run a loose main when the block has a statement', async () => {
		const driver = await startReady();
		const messages = await driver.run('void main() { System.out.println("no"); }\nint x = 2;');
		expect(outOf(messages)).toBe('');
	});

	it('does not run a loose main that returns a value', async () => {
		const driver = await startReady();
		const messages = await driver.run('int main() { System.out.println("no"); return 1; }');
		expect(outOf(messages)).toBe('');
	});

	it('does not run when a block has two loose mains with different parameters', async () => {
		const driver = await startReady();
		const messages = await driver.run(
			'void main() { System.out.println("one"); }\nvoid main(String[] a) { System.out.println("two"); }',
		);
		expect(outOf(messages)).toBe('');
		expect(errorsOf(messages)).toEqual([]);
	});

	it('does not run an earlier main again in a block that defines other things', async () => {
		const driver = await startReady();
		await driver.run('void main() { System.out.println("first"); }');
		const messages = await driver.run('void helper() {}');
		expect(outOf(messages)).toBe('');
	});
});

describe('Java driver: what happens inside main', () => {
	it('reports an exception of main with the line of the block', async () => {
		const driver = await startReady();
		const messages = await driver.run(
			[
				'public class Boom {',
				'    static int divide(int a, int b) {',
				'        return a / b;',
				'    }',
				'    public static void main(String[] args) {',
				'        System.out.println("before");',
				'        divide(1, 0);',
				'    }',
				'}',
			].join('\n'),
		);
		expect(outOf(messages)).toBe('before\n');
		const [error] = errorsOf(messages);
		expect(error).toMatchObject({ kind: 'ArithmeticException', line: 3 });
		expect(error?.text).toContain('ArithmeticException: / by zero');
		expect(error?.text).toContain('Boom.divide(block 1, line 3)');
		expect(error?.text).toContain('Boom.main(block 1, line 7)');
		expect(doneOf(messages)).toEqual([expect.objectContaining({ ok: false })]);
	});

	it('reports an exception of a loose main', async () => {
		const driver = await startReady();
		const messages = await driver.run(
			'void main() {\n    String s = null;\n    s.length();\n}',
		);
		const [error] = errorsOf(messages);
		expect(error).toMatchObject({ kind: 'NullPointerException', line: 3 });
	});

	it('reads input in main', async () => {
		const driver = await startReady();
		const messages = await runWithInput(
			driver,
			[
				'class Greeter {',
				'    public static void main(String[] args) {',
				'        var in = new Scanner(System.in);',
				'        System.out.println("Hi " + in.nextLine());',
				'    }',
				'}',
			].join('\n'),
			['Ada'],
		);
		expect(outOf(messages)).toBe('Hi Ada\n');
	});

	it('restarts the session when main calls System.exit', async () => {
		const driver = await startReady();
		await driver.run('int kept = 1;');
		const messages = await driver.run(
			'class Quit { public static void main(String[] args) { System.exit(2); } }',
		);
		const [error] = errorsOf(messages);
		expect(error).toMatchObject({ kind: 'SystemExit' });
		expect(doneOf(messages)).toEqual([expect.objectContaining({ ok: false })]);
		expect(plainValuesOf(await driver.run('1 + 1'))).toEqual(['2']);
	});

	it('does not run main when the class has a compile error', async () => {
		const driver = await startReady();
		const messages = await driver.run(
			HELLO.replace('System.out', 'int broken = "text"; System.out'),
		);
		expect(errorsOf(messages)).toEqual([expect.objectContaining({ kind: 'CompileError' })]);
		expect(outOf(messages)).toBe('');
	});
});

describe('Java driver: package lines', () => {
	it('refuses a block with a package line and evaluates nothing', async () => {
		const driver = await startReady();
		const messages = await driver.run('package demo;\nint x = 1;');
		const [error] = errorsOf(messages);
		expect(error).toMatchObject({ kind: 'PackageNotSupported', line: 1 });
		expect(error?.text).toContain('package');
		expect(doneOf(messages)).toEqual([expect.objectContaining({ ok: false })]);
		const after = await driver.run('x');
		expect(errorsOf(after)).toEqual([expect.objectContaining({ kind: 'CompileError' })]);
	});

	it('finds the package line after comments and blank lines', async () => {
		const driver = await startReady();
		const messages = await driver.run(
			'// my program\n/* more\n   lines */\n\n  package demo.app ;\nclass A {}',
		);
		expect(errorsOf(messages)).toEqual([
			expect.objectContaining({ kind: 'PackageNotSupported', line: 5 }),
		]);
	});

	it('refuses a block with a package line and a class with main', async () => {
		const driver = await startReady();
		const messages = await driver.run(`package demo;\n\n${HELLO}`);
		expect(errorsOf(messages)).toEqual([
			expect.objectContaining({ kind: 'PackageNotSupported' }),
		]);
		expect(outOf(messages)).toBe('');
	});

	it('does not mistake a name that starts with package for a package line', async () => {
		const driver = await startReady();
		const names = await driver.run('int packages = 3;\nint package1 = 4;\npackages + package1');
		expect(plainValuesOf(names)).toEqual(['7']);
		const text = await driver.run('String s = "package x;";\n// package y;\ns');
		expect(plainValuesOf(text)).toEqual(['"package x;"']);
	});

	it('counts a refused block as a run', async () => {
		const driver = await startReady();
		await driver.run('package a;');
		const messages = await driver.run('1');
		expect(doneOf(messages)).toEqual([expect.objectContaining({ ok: true, n: 2 })]);
	});
});
