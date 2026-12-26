import { describe, expect, it } from 'vitest';
import {
	doneOf,
	errorsOf,
	outOf,
	plainValuesOf,
	typesOf,
	useJavaDrivers,
	useSharedJavaDriver,
} from '../../support/java-driver';

const startReady = useJavaDrivers();

describe('Java driver: compile errors', () => {
	const shared = useSharedJavaDriver();

	it.each([
		[
			'a wrong type',
			'int a = 1;\nint b = 2;\nint y = "s";',
			3,
			'incompatible types: String cannot be converted to int\nint y = "s";\n        ^',
		],
		[
			'a missing symbol, with its detail below the caret',
			'int x = 1;\nfoo + 1',
			2,
			'cannot find symbol\nfoo + 1\n^\n  symbol: variable foo',
		],
		['a missing semicolon', 'int x = 1\nint y = 2;', 1, "';' expected\nint x = 1\n         ^"],
		[
			'an unclosed brace',
			'class A {\n    int f() {\n        return 1;\n',
			3,
			'reached end of file while parsing\n        return 1;\n                 ^',
		],
		[
			'an error inside a method over several lines',
			'int run() {\n    int total = 0;\n    String s = total;\n    return 1;\n}',
			3,
			'incompatible types: int cannot be converted to String\n    String s = total;\n               ^',
		],
		[
			'an error after comments and empty lines',
			'// first\n\n/* second */\n\nboolean b = 5;',
			5,
			'incompatible types: int cannot be converted to boolean\nboolean b = 5;\n            ^',
		],
		[
			'a tab in the source line',
			'int\tt = "x";',
			1,
			'incompatible types: String cannot be converted to int\nint\tt = "x";\n   \t    ^',
		],
		[
			'windows line endings',
			'int a = 1;\r\nint b = "x";\r\nint c = 3;',
			2,
			'incompatible types: String cannot be converted to int\nint b = "x";\n        ^',
		],
		[
			'a method that does not exist on a type',
			'String s = "a";\ns.size()',
			2,
			'cannot find symbol\ns.size()\n ^\n  symbol: method size()\n  location: variable s of type String',
		],
		['a wrong call', 'Math.max("a", 1)', 1, 'no suitable method found for max(String,int)'],
	])('reports %s', async (_name, code, line, text) => {
		const driver = shared();
		const messages = await driver.run(code);
		const [error] = errorsOf(messages);
		expect(errorsOf(messages)).toHaveLength(1);
		expect(error).toMatchObject({ kind: 'CompileError', line });
		expect(error?.text.startsWith(text)).toBe(true);
		expect(doneOf(messages)).toEqual([expect.objectContaining({ ok: false })]);
		expect(plainValuesOf(messages)).toEqual([]);
	});

	it('lists a second error with its own line', async () => {
		const driver = shared();
		const messages = await driver.run('Foo a = new Bar();');
		const [error] = errorsOf(messages);
		expect(error?.line).toBe(1);
		expect(error?.text).toContain('symbol: class Foo');
		expect(error?.text).toContain('\n\nline 1: cannot find symbol\nFoo a = new Bar();\n');
		expect(error?.text).toContain('symbol: class Bar');
	});

	it('keeps the snippets before the error and does not run the ones after it', async () => {
		const driver = await startReady();
		const messages = await driver.run(
			'int a = 1;\nSystem.out.println("before");\nint b = "x";\nSystem.out.println("after");\nint c = 3;',
		);
		expect(outOf(messages)).toBe('before\n');
		expect(typesOf(messages)).toEqual(['out', 'error', 'done']);
		const next = await driver.run('a');
		expect(plainValuesOf(next)).toEqual(['1']);
		const missing = await driver.run('c');
		expect(errorsOf(missing)[0]).toMatchObject({ kind: 'CompileError', line: 1 });
	});

	it('keeps working after an error and counts the run', async () => {
		const driver = await startReady();
		await driver.run('int x = ;');
		const messages = await driver.run('1 + 1');
		expect(plainValuesOf(messages)).toEqual(['2']);
		expect(doneOf(messages)).toEqual([expect.objectContaining({ ok: true, n: 2 })]);
	});

	it('does not read the error text as code', async () => {
		const driver = await startReady();
		const messages = await driver.run('String s = "}\\"{ \\u0041";\nint n = s;');
		expect(errorsOf(messages)[0]).toMatchObject({ kind: 'CompileError', line: 2 });
		expect(driver.rejected).toEqual([]);
	});
});

describe('Java driver: exceptions', () => {
	const shared = useSharedJavaDriver();

	it('names the exception, its message and the line in the block', async () => {
		const driver = await startReady();
		const messages = await driver.run(
			'int[] a = new int[1];\nSystem.out.println("start");\na[3] = 1;',
		);
		const [error] = errorsOf(messages);
		expect(error).toMatchObject({ kind: 'ArrayIndexOutOfBoundsException', line: 3 });
		expect(error?.text).toBe(
			'ArrayIndexOutOfBoundsException: Index 3 out of bounds for length 1\n    at (block 1, line 3)',
		);
		expect(outOf(messages)).toBe('start\n');
		expect(doneOf(messages)).toEqual([expect.objectContaining({ ok: false })]);
	});

	it('shows the frames of user methods and classes, with the lines of the block', async () => {
		const driver = await startReady();
		const messages = await driver.run(
			[
				'class Calculator {',
				'    int divide(int a, int b) {',
				'        return a / b;',
				'    }',
				'    int twice(int a) {',
				'        return divide(a, 0) * 2;',
				'    }',
				'}',
				'',
				'int go() { return new Calculator().twice(5); }',
				'go()',
			].join('\n'),
		);
		const [error] = errorsOf(messages);
		expect(error).toMatchObject({ kind: 'ArithmeticException', line: 3 });
		expect(error?.text).toBe(
			[
				'ArithmeticException: / by zero',
				'    at Calculator.divide(block 1, line 3)',
				'    at Calculator.twice(block 1, line 6)',
				'    at go(block 1, line 10)',
				'    at (block 1, line 11)',
			].join('\n'),
		);
	});

	it('points at the call when the code that failed came from an earlier block', async () => {
		const driver = await startReady();
		await driver.run('int divide(int a, int b) {\n    return a / b;\n}');
		const messages = await driver.run('int x = 1;\n\nSystem.out.println(divide(x, 0));');
		const [error] = errorsOf(messages);
		expect(error).toMatchObject({ kind: 'ArithmeticException', line: 3 });
		expect(error?.text).toBe(
			[
				'ArithmeticException: / by zero',
				'    at divide(block 1, line 2)',
				'    at (block 2, line 3)',
			].join('\n'),
		);
	});

	it('keeps the variables set before the exception', async () => {
		const driver = await startReady();
		await driver.run('int done = 1;\nint[] a = {};\nint bad = a[0];\nint never = 2;');
		const messages = await driver.run('done');
		expect(plainValuesOf(messages)).toEqual(['1']);
		expect(errorsOf(await driver.run('never'))[0]).toMatchObject({ kind: 'CompileError' });
	});

	it('names a class written by the learner, and its cause', async () => {
		const driver = await startReady();
		const messages = await driver.run(
			[
				'class AppException extends RuntimeException {',
				'    AppException(String message, Throwable cause) { super(message, cause); }',
				'}',
				'throw new AppException("could not start", new IllegalStateException("no port"));',
			].join('\n'),
		);
		const [error] = errorsOf(messages);
		expect(error).toMatchObject({ kind: 'AppException', line: 4 });
		expect(error?.text.split('\n')[0]).toBe('AppException: could not start');
		expect(error?.text).toContain('Caused by: IllegalStateException: no port');
		expect(error?.text).not.toContain('JShell');
	});

	it('writes an exception without a message as its name', async () => {
		const driver = shared();
		const messages = await driver.run('throw new UnsupportedOperationException();');
		const [error] = errorsOf(messages);
		expect(error?.text.split('\n')[0]).toBe('UnsupportedOperationException');
	});

	it('names an exception from the library by its short name', async () => {
		const driver = shared();
		const messages = await driver.run('new Scanner("").nextLine()');
		const [error] = errorsOf(messages);
		expect(error).toMatchObject({ kind: 'NoSuchElementException', line: 1 });
		expect(error?.text.split('\n')[0]).toBe('NoSuchElementException: No line found');
	});

	it('shortens a stack overflow', async () => {
		const driver = shared();
		const messages = await driver.run(
			'int deep(int n) {\n    return deep(n + 1) + 1;\n}\ndeep(0)',
		);
		const [error] = errorsOf(messages);
		expect(error).toMatchObject({ kind: 'StackOverflowError', line: 2 });
		expect(error?.text.length).toBeLessThan(600);
		expect(error?.text).toContain('at deep(block');
		expect(error?.text).toContain('repeated');
	});

	it('keeps working after an exception and counts the run', async () => {
		const driver = await startReady();
		await driver.run('throw new RuntimeException("x");');
		const messages = await driver.run('1 + 1');
		expect(plainValuesOf(messages)).toEqual(['2']);
		expect(doneOf(messages)).toEqual([expect.objectContaining({ ok: true, n: 2 })]);
	});

	it('shows an exception that a user thread did not catch as text, and the block goes on', async () => {
		const driver = shared();
		const messages = await driver.run(
			'var t = new Thread(() -> { throw new IllegalStateException("in thread"); });\nt.start();\nt.join();\n"after"',
		);
		expect(outOf(messages, 'stderr')).toContain('Exception in thread');
		expect(outOf(messages, 'stderr')).toContain('IllegalStateException: in thread');
		expect(plainValuesOf(messages)).toEqual(['"after"']);
		expect(doneOf(messages)).toEqual([expect.objectContaining({ ok: true })]);
	});

	it('prints a stack trace that the code asks for, without the inside of jshell', async () => {
		const driver = shared();
		const messages = await driver.run(
			[
				'void check() {',
				'    try { Integer.parseInt("x"); } catch (Exception e) { e.printStackTrace(); }',
				'}',
				'check()',
			].join('\n'),
		);
		const text = outOf(messages, 'stderr');
		expect(text.split('\n')[0]).toBe('java.lang.NumberFormatException: For input string: "x"');
		expect(text).toContain('\tat java.base/java.lang.Integer.parseInt(');
		expect(text).toContain('\tat check(your code)\n\tat (your code)\n');
		expect(text).not.toMatch(/jshell|JShell|reflect/i);
		expect(errorsOf(messages)).toEqual([]);
	});

	it('leaves ordinary output alone, even when it looks like a frame of jshell', async () => {
		const driver = shared();
		const messages = await driver.run(
			[
				'System.out.print("\\tat jdk.jshell/example\\n");',
				'System.err.print("see REPL.$JShell$12.size\\n");',
				'System.out.print("Hello\\n\\tat jdk.jshell/example\\n");',
			].join('\n'),
		);
		expect(outOf(messages, 'stdout')).toBe(
			'\tat jdk.jshell/example\nHello\n\tat jdk.jshell/example\n',
		);
		expect(outOf(messages, 'stderr')).toBe('see REPL.$JShell$12.size\n');
	});

	it('names a failing method of a class in a printed stack trace', async () => {
		const driver = shared();
		const messages = await driver.run(
			[
				'class Box {',
				'    void open() { new Thread(() -> { throw new IllegalStateException("closed"); }).start(); }',
				'}',
				'new Box().open();',
				'Thread.sleep(300);',
			].join('\n'),
		);
		const text = outOf(messages, 'stderr');
		expect(text).toContain('IllegalStateException: closed\n\tat Box.lambda(your code)\n');
		expect(text).not.toMatch(/jshell|JShell/i);
	});

	it('does not show the inside of jshell in the message of an exception', async () => {
		const driver = shared();
		const messages = await driver.run('String s = null;\ns.length()');
		const [error] = errorsOf(messages);
		expect(error?.text.split('\n')[0]).toBe(
			'NullPointerException: Cannot invoke "String.length()" because "s" is null',
		);
	});
});

describe('Java driver: methods that use something not defined yet', () => {
	it('keeps the method, says what is missing, and works once it is defined', async () => {
		const driver = await startReady();
		const first = await driver.run('int h() {\n    return missing() + 1;\n}');
		expect(errorsOf(first)).toEqual([]);
		expect(doneOf(first)).toEqual([expect.objectContaining({ ok: true })]);
		expect(outOf(first, 'stderr')).toBe(
			'warning: method h() uses method missing(), which is not defined yet. It is saved. Define missing() before you call h().\n',
		);
		await driver.run('int missing() { return 41; }');
		const messages = await driver.run('h()');
		expect(plainValuesOf(messages)).toEqual(['42']);
		expect(outOf(messages)).toBe('');
	});

	it('says so when a class uses a class that is not defined yet', async () => {
		const driver = await startReady();
		const messages = await driver.run('class Dog extends Animal {}');
		expect(outOf(messages, 'stderr')).toContain('Dog');
		expect(outOf(messages, 'stderr')).toContain('Animal');
		expect(errorsOf(messages)).toEqual([]);
		await driver.run('class Animal { String sound() { return "..."; } }');
		expect(plainValuesOf(await driver.run('new Dog().sound()'))).toEqual(['"..."']);
	});

	it('stops with a clear error when the method is called too early', async () => {
		const driver = await startReady();
		await driver.run('int h() { return missing(); }');
		const messages = await driver.run('System.out.println("calling");\nh()');
		const [error] = errorsOf(messages);
		expect(error).toMatchObject({ kind: 'UnresolvedReference', line: 2 });
		expect(error?.text.split('\n')[0]).toBe(
			'method h() cannot run yet. It uses method missing(), which is not defined. Define missing() first.',
		);
		expect(doneOf(messages)).toEqual([expect.objectContaining({ ok: false })]);
	});

	it('warns when a new definition breaks a method defined before', async () => {
		const driver = await startReady();
		await driver.run(
			'class Animal { String name() { return "a"; } }\nString describe(Animal a) { return a.name(); }',
		);
		const messages = await driver.run('class Animal { }');
		expect(outOf(messages, 'stderr')).toContain('describe');
		expect(errorsOf(messages)).toEqual([]);
	});
});

describe('Java driver: frames of the Java library', () => {
	it('names a frame inside the library "Java library" and keeps the block line', async () => {
		const driver = await startReady();
		const messages = await driver.run('int n = 1;\nInteger.parseInt("x");');
		const [error] = errorsOf(messages);
		expect(error).toMatchObject({ kind: 'NumberFormatException', line: 2 });
		expect(error?.text).toContain('at java.lang.Integer.parseInt(Java library)');
		expect(error?.text).toContain('at (block 1, line 2)');
		expect(error?.text).not.toContain('unknown');
	});

	it('shows a frame that is the same twice in a row as it is, not as a count', async () => {
		const driver = await startReady();
		const messages = await driver.run('new Scanner("a").nextInt();');
		const [error] = errorsOf(messages);
		expect(error?.text).not.toContain('repeated 1 more');
	});
});
