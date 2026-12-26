import { describe, expect, it } from 'vitest';
import {
	doneOf,
	errorsOf,
	notesOf,
	outOf,
	plainValuesOf,
	typesOf,
	useJavaDrivers,
	useSharedJavaDriver,
} from '../../support/java-driver';

const startReady = useJavaDrivers();

const synchronizedAdvice =
	'Put the code inside a class (class Counter { synchronized void inc() { ... } }) and it works like normal Java.';

describe('Java driver: modifiers that jshell does not enforce', () => {
	const shared = useSharedJavaDriver();

	it('says that final is ignored on a variable outside a class, before the snippet runs', async () => {
		const driver = shared();
		const messages = await driver.run('final int a = 1;\na = 5;\na');
		expect(errorsOf(messages)).toEqual([]);
		expect(plainValuesOf(messages)).toEqual(['5']);
		expect(notesOf(messages)).toEqual([
			'Note: "final" is ignored on a variable outside a class in this session, so it can be changed. Put it inside a class (a field) and Java enforces it. (line 1)',
		]);
		expect(outOf(messages, 'stdout')).toBe('');
		expect(typesOf(messages)).toEqual(['out', 'value', 'done']);
		expect(messages[0]).toMatchObject({ type: 'out', stream: 'stderr' });
	});

	it('says that volatile is ignored on a variable outside a class', async () => {
		const driver = shared();
		const messages = await driver.run('volatile boolean running = true;');
		expect(errorsOf(messages)).toEqual([]);
		expect(notesOf(messages)).toEqual([
			'Note: "volatile" is ignored on a variable outside a class in this session, so threads may not behave as in a real class. Put it inside a class (a field) and it works like normal Java. (line 1)',
		]);
	});

	it('gives one note for each modifier, in source order', async () => {
		const driver = shared();
		const messages = await driver.run('final volatile int both = 1;');
		expect(errorsOf(messages)).toEqual([]);
		expect(notesOf(messages)).toHaveLength(2);
		expect(notesOf(messages)[0]).toContain('"final"');
		expect(notesOf(messages)[1]).toContain('"volatile"');
	});

	it('gives one note for a declaration of several variables', async () => {
		const driver = shared();
		const messages = await driver.run('final int p = 1, q = 2;');
		expect(notesOf(messages)).toHaveLength(1);
	});

	it('names the line of the block where the declaration starts', async () => {
		const driver = shared();
		const messages = await driver.run(
			'int before = 0;\n\n// a comment\nint more = 1;\nfinal int third = 3;',
		);
		expect(notesOf(messages)).toHaveLength(1);
		expect(notesOf(messages)[0]).toMatch(/\(line 5\)$/);
	});

	it('finds the modifier after an annotation and in front of var', async () => {
		const driver = shared();
		const messages = await driver.run(
			'@SuppressWarnings("unused") final var annotated = "x";\n/* c */ final /* d */ var spaced = 2;',
		);
		expect(errorsOf(messages)).toEqual([]);
		expect(notesOf(messages)).toHaveLength(2);
		expect(notesOf(messages)[0]).toMatch(/\(line 1\)$/);
		expect(notesOf(messages)[1]).toMatch(/\(line 2\)$/);
	});

	it('says that synchronized is ignored on a variable', async () => {
		const driver = shared();
		const messages = await driver.run('synchronized int guarded = 1;');
		expect(errorsOf(messages)).toEqual([]);
		expect(notesOf(messages)).toEqual([
			'Note: "synchronized" is not allowed on a variable in Java and is ignored here. Use a synchronized method or block inside a class to protect it. (line 1)',
		]);
	});

	it('says that abstract is ignored on a variable', async () => {
		const driver = shared();
		const messages = await driver.run('abstract int shape = 1;');
		expect(errorsOf(messages)).toEqual([]);
		expect(notesOf(messages)).toEqual([
			'Note: "abstract" is not allowed on a variable in Java and is ignored here. (line 1)',
		]);
	});

	it('says that abstract is not allowed on a method outside a class', async () => {
		const driver = shared();
		const messages = await driver.run('int one = 1;\nabstract void area();');
		expect(notesOf(messages)).toContain(
			'Note: "abstract" is not allowed on a method outside a class in this session. Put it inside an abstract class (abstract class Shape { abstract double area(); }). (line 2)',
		);
	});

	it('gives one note for each modifier of a declaration of several variables', async () => {
		const driver = shared();
		const messages = await driver.run('final abstract int a = 1, b = 2;');
		expect(notesOf(messages)).toHaveLength(2);
		expect(notesOf(messages)[0]).toContain('"final"');
		expect(notesOf(messages)[1]).toContain('"abstract"');
	});

	it('notes abstract on a generic method behind an annotation', async () => {
		const driver = shared();
		const messages = await driver.run(
			'@SuppressWarnings("unused") abstract <T> void show(T item);',
		);
		expect(notesOf(messages)).toHaveLength(1);
		expect(notesOf(messages)[0]).toContain('"abstract" is not allowed on a method');
	});

	it('adds no second note to synchronized on a method, which jshell refuses', async () => {
		const driver = shared();
		const messages = await driver.run('synchronized void inc() { }');
		expect(notesOf(messages)).toEqual([]);
		expect(errorsOf(messages)).toHaveLength(1);
	});

	it('does not say that abstract is wrong inside an abstract class', async () => {
		const driver = shared();
		const messages = await driver.run('abstract class Shape { abstract double area(); }');
		expect(errorsOf(messages)).toEqual([]);
		expect(notesOf(messages)).toEqual([]);
	});

	it('says nothing about static, private and public', async () => {
		const driver = shared();
		const messages = await driver.run(
			'static int s = 1;\nprivate int r = 2;\npublic int u = 3;\npublic static int twice(int n) { return n * 2; }\ntwice(s + r + u)',
		);
		expect(errorsOf(messages)).toEqual([]);
		expect(plainValuesOf(messages)).toEqual(['12']);
		expect(outOf(messages)).toBe('');
	});

	it('does not change the result of the block', async () => {
		const driver = shared();
		const messages = await driver.run(
			'final int w = 20;\nvolatile int z = 22;\nSystem.out.print(w + z);',
		);
		expect(outOf(messages, 'stdout')).toBe('42');
		expect(doneOf(messages)).toMatchObject([{ ok: true }]);
	});

	describe('does not warn when the word is not a modifier of a variable', () => {
		it.each([
			['a name that starts with the word', 'int finalCount = 3;\nfinalCount'],
			[
				'a name that is the word with more letters',
				'int volatileSum = 1, synchronizedAt = 2;',
			],
			['a string', 'String s1 = "final volatile synchronized";\ns1'],
			['a text block', 'String s2 = """\n    final int a = 1;\n    """;'],
			['a character and an escaped quote', 'String s3 = "\\" final \\"" + \'f\';'],
			['a line comment', '// final int hidden = 1;\nint shown = 1;'],
			['a block comment', '/* volatile int hidden = 1; */\nint shown2 = 1;'],
			['a string in an annotation', '@SuppressWarnings("final") int annotated2 = 1;'],
			['a final local variable in a method', 'int local() { final int k = 1; return k; }'],
			['a final parameter', 'int param(final int k) { return k; }'],
			[
				'members of a class',
				'class Fields { final int a = 1; volatile boolean b; synchronized void m() { } }',
			],
			[
				'a synchronized block',
				'Object lock = new Object();\nsynchronized (lock) { System.out.print("in"); }',
			],
			['a final class', 'final class Sealed { }'],
			[
				'a lambda that uses a final local variable',
				'Runnable r = () -> { final int k = 1; };',
			],
		])('for %s', async (_name, code) => {
			const driver = shared();
			const messages = await driver.run(code);
			expect(errorsOf(messages)).toEqual([]);
			expect(notesOf(messages)).toEqual([]);
		});
	});
});

describe('Java driver: synchronized outside a class', () => {
	const shared = useSharedJavaDriver();

	it('is refused by jshell, and the error says what to do', async () => {
		const driver = shared();
		const messages = await driver.run('int one = 1;\n\nsynchronized void inc() { }');
		const [error] = errorsOf(messages);
		expect(error).toMatchObject({ kind: 'CompileError', line: 3 });
		expect(error?.text).toContain("Modifier 'synchronized' not permitted");
		expect(error?.text).toContain(
			'Note: "synchronized" is not allowed on a method outside a class in this session.',
		);
		expect(error?.text).toContain(synchronizedAdvice);
		expect(doneOf(messages)).toMatchObject([{ ok: false }]);
	});

	it('adds no advice to other compile errors', async () => {
		const driver = shared();
		const messages = await driver.run('int bad() { return "x"; }');
		const [error] = errorsOf(messages);
		expect(error?.kind).toBe('CompileError');
		expect(error?.text).not.toContain('synchronized');
	});

	it('adds no advice to a synchronized block that has an error', async () => {
		const driver = shared();
		const messages = await driver.run(
			'Object lock2 = new Object();\nsynchronized (lock2) { int n = "x"; }',
		);
		const [error] = errorsOf(messages);
		expect(error?.kind).toBe('CompileError');
		expect(error?.text).not.toContain('Note:');
	});
});

describe('Java driver: final outside and inside a class', () => {
	it('is accepted and noted outside a class, and refused inside one', async () => {
		const driver = await startReady();
		const outside = await driver.run('final int a = 1;\na = 5;\na');
		expect(errorsOf(outside)).toEqual([]);
		expect(plainValuesOf(outside)).toEqual(['5']);
		expect(notesOf(outside)).toHaveLength(1);
		const inside = await driver.run('class Box { final int a = 1; void set() { a = 5; } }');
		expect(errorsOf(inside)[0]?.text).toContain('cannot assign a value to final variable a');
		expect(notesOf(inside)).toEqual([]);
	});
});
