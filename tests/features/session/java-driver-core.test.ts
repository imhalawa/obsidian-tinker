import { describe, expect, it } from 'vitest';
import {
	doneOf,
	errorsOf,
	outOf,
	plainValuesOf,
	startJavaDriver,
	typesOf,
	useJavaDrivers,
	useSharedJavaDriver,
	valuesOf,
} from '../../support/java-driver';

const startReady = useJavaDrivers();

describe('Java driver: running blocks', () => {
	it('is ready within ten seconds, also when tests run in parallel', async () => {
		const started = Date.now();
		const driver = startJavaDriver();
		try {
			await driver.waitFor((message) => message.type === 'ready');
			expect(Date.now() - started).toBeLessThan(10_000);
		} finally {
			await driver.stop();
		}
	});

	it('keeps variables, methods, classes, records, interfaces, enums and imports for the next run', async () => {
		const driver = await startReady();
		await driver.run(
			[
				'import java.time.DayOfWeek;',
				'int x = 41;',
				'int inc(int n) { return n + 1; }',
				'class Box { static int size = 3; }',
				'record Point(int x, int y) {}',
				'interface Shape { double area(); }',
				'enum Color { RED, GREEN }',
			].join('\n'),
		);
		const messages = await driver.run(
			'inc(x) + " " + Box.size + " " + new Point(1, 2) + " " + Color.GREEN + " " + DayOfWeek.MONDAY + " " + ((Shape) () -> 2.5).area()',
		);
		expect(plainValuesOf(messages)).toEqual(['"42 3 Point[x=1, y=2] GREEN MONDAY 2.5"']);
	});

	it('replaces a variable, a method and a class when it is defined again', async () => {
		const driver = await startReady();
		await driver.run(
			'int x = 1;\nString hello() { return "one"; }\nclass Dog { String sound() { return "woof"; } }',
		);
		await driver.run(
			'int x = 2;\nString hello() { return "two"; }\nclass Dog { String sound() { return "wow"; } }',
		);
		const messages = await driver.run('x + hello() + new Dog().sound()');
		expect(plainValuesOf(messages)).toEqual(['"2twowow"']);
	});

	it('knows the default imports of jshell', async () => {
		const driver = await startReady();
		const messages = await driver.run(
			[
				'var list = List.of(3, 1, 2);',
				'var sorted = list.stream().sorted().map(String::valueOf).collect(Collectors.joining(","));',
				'var big = new BigInteger("123456789012345678901234567890").add(BigInteger.ONE);',
				'var path = Path.of("a", "b").getFileName();',
				'var matcher = Pattern.compile("[a-z]+").matcher("abc 123");',
				'Function<Integer, Integer> twice = n -> n * 2;',
				'var map = new ConcurrentHashMap<String, Integer>();',
				'var file = new File("x.txt").getName();',
				'var uri = URI.create("http://localhost/a").getPath();',
				'sorted + " " + big + " " + path + " " + matcher.find() + " " + twice.apply(4) + " " + map.size() + " " + file + " " + uri',
			].join('\n'),
		);
		expect(errorsOf(messages)).toEqual([]);
		expect(plainValuesOf(messages)).toEqual([
			'"1,2,3 123456789012345678901234567891 b true 8 0 x.txt /a"',
		]);
	});
});

describe('Java driver: values', () => {
	const shared = useSharedJavaDriver();

	it.each([
		['a sum', '1 + 1', '2'],
		['a string, quoted', '"hi"', '"hi"'],
		['a string with escapes', '"a\\nb\\"c"', '"a\\nb\\"c"'],
		['a char', "'c'", "'c'"],
		['a double', '1.5', '1.5'],
		['null', 'null', 'null'],
		['a boolean', '3 > 2', 'true'],
		['a list', 'List.of(1, 2)', '[1, 2]'],
		['a map', 'Map.of("a", 1)', '{a=1}'],
		['a set of strings', 'new TreeSet<>(List.of("b", "a"))', '[a, b]'],
		['an optional', 'Optional.of(3)', 'Optional[3]'],
		['a record', 'record P(int x, int y) {}\nnew P(1, 2)', 'P[x=1, y=2]'],
		['an enum constant', 'enum E { A, B }\nE.A', 'A'],
		['an assignment', 'int x = 1;\nx = 5', '5'],
		['an int array', 'new int[]{1, 2, 3}', '[1, 2, 3]'],
		['an empty array', 'new int[0]', '[]'],
		['a string array, without quotes', 'new String[]{"a", "b"}', '[a, b]'],
		['a char array', "new char[]{'a', 'b'}", '[a, b]'],
		['a double array', 'new double[]{1.5, 2}', '[1.5, 2.0]'],
		['a null in an array', 'new String[]{null, "x"}', '[null, x]'],
		['a nested array', 'new int[][]{{1, 2}, {3}, {}}', '[[1, 2], [3], []]'],
		['a deep array', 'new int[][][]{{{1}, {2, 3}}}', '[[[1], [2, 3]]]'],
		[
			'strings with commas and braces in an array',
			'new String[]{"a, b", "} {", "q\\"r"}',
			'[a, b, } {, q"r]',
		],
		[
			'an array of objects',
			'new Object[]{1, "s", null, new int[]{4}, List.of(5, 6)}',
			'[1, s, null, [4], [5, 6]]',
		],
		[
			'an array of records',
			'record R(int a, int b) {}\nnew R[]{new R(1, 2), new R(3, 4)}',
			'[R[a=1, b=2], R[a=3, b=4]]',
		],
		['an array of lists', 'new List[]{List.of(1, 2), List.of()}', '[[1, 2], []]'],
	])('sends %s as text', async (_name, code, expected) => {
		const driver = shared();
		const messages = await driver.run(code);
		expect(errorsOf(messages)).toEqual([]);
		expect(valuesOf(messages)).toEqual([{ 'text/plain': expected }]);
	});

	it.each([
		['a declaration', 'int x = 1;'],
		['a var declaration', 'var y = 2;'],
		['a print', 'System.out.println("hi");'],
		['a method', 'void f() {}'],
		['a class', 'class A {}'],
		['an import', 'import java.util.*;'],
		['a loop', 'for (int i = 0; i < 2; i++) {}'],
		['an if', 'if (true) {}'],
		['a call of a method that returns nothing', 'void f() {}\nf()'],
		['comments only', '// nothing here\n/* or here */'],
		['nothing', ''],
	])('sends no value for %s', async (_name, code) => {
		const driver = shared();
		const messages = await driver.run(code);
		expect(valuesOf(messages)).toEqual([]);
		expect(doneOf(messages)).toEqual([expect.objectContaining({ ok: true })]);
	});

	it('sends only the value of the last snippet', async () => {
		const driver = shared();
		const messages = await driver.run('1 + 1;\n"two";\n2 + 2 // the sum');
		expect(plainValuesOf(messages)).toEqual(['4']);
	});

	it('sends no value when the last snippet is a declaration after an expression', async () => {
		const driver = shared();
		const messages = await driver.run('1 + 1;\nint y = 3;');
		expect(valuesOf(messages)).toEqual([]);
	});

	it('reads an expression over several lines and with comments before it', async () => {
		const driver = shared();
		const messages = await driver.run('// a list\n\nList.of(1,\n    2,\n    3 /* three */)');
		expect(plainValuesOf(messages)).toEqual(['[1, 2, 3]']);
	});

	// jshell itself stops a value at about 20,000 characters, so a message never gets near the limit.
	it('sends a very long value in a message of reasonable size', async () => {
		const driver = shared();
		const messages = await driver.run(
			'class Big { public String toString() { return "é".repeat(600000); } }\nnew Big()',
		);
		const [text] = plainValuesOf(messages);
		expect(text?.startsWith('éé')).toBe(true);
		expect(text?.length).toBeLessThan(50000);
		expect(driver.rejected).toEqual([]);
	});

	it('shows a long array in a short form', async () => {
		const driver = shared();
		const messages = await driver.run('new int[200000]');
		const [text] = plainValuesOf(messages);
		expect(text?.startsWith('[0, 0, 0')).toBe(true);
		expect(text?.length).toBeLessThan(500000);
		expect(driver.rejected).toEqual([]);
	});
});

describe('Java driver: output', () => {
	const shared = useSharedJavaDriver();
	it('sends printed text as out messages before the value and the done', async () => {
		const driver = shared();
		const messages = await driver.run('System.out.println("hello");\n1 + 1');
		expect(typesOf(messages)).toEqual(['out', 'value', 'done']);
		expect(outOf(messages)).toBe('hello\n');
	});

	it('keeps stdout and stderr apart, in order', async () => {
		const driver = shared();
		const messages = await driver.run(
			'System.out.print("a");\nSystem.err.print("b");\nSystem.out.print("c");\nSystem.err.print("d");',
		);
		expect(
			messages.flatMap((message) =>
				message.type === 'out' ? [`${message.stream}:${message.text}`] : [],
			),
		).toEqual(['stdout:a', 'stderr:b', 'stdout:c', 'stderr:d']);
	});

	it('prints text with accents, symbols and emoji', async () => {
		const driver = shared();
		const messages = await driver.run('System.out.println("héllo ✓ 日本語 😀");');
		expect(outOf(messages)).toBe('héllo ✓ 日本語 😀\n');
	});

	it('reads text with accents and emoji in the code', async () => {
		const driver = shared();
		const messages = await driver.run(
			'String s = "é✓😀";\ns.length() + " " + s.codePointCount(0, s.length())',
		);
		expect(plainValuesOf(messages)).toEqual(['"4 3"']);
	});

	it('sends the last print before done, every time', async () => {
		const driver = shared();
		for (let index = 0; index < 5; index += 1) {
			const messages = await driver.run(`System.out.print("last ${String(index)}");`);
			expect(typesOf(messages)).toEqual(['out', 'done']);
			expect(outOf(messages)).toBe(`last ${String(index)}`);
		}
	});

	it('groups many small prints into few messages', async () => {
		const driver = shared();
		const messages = await driver.run(
			'for (int i = 0; i < 100000; i++) System.out.println("line " + i);',
		);
		const lines = outOf(messages).split('\n');
		expect(lines).toHaveLength(100001);
		expect(lines[0]).toBe('line 0');
		expect(lines[99999]).toBe('line 99999');
		expect(messages.length).toBeLessThan(2000);
		expect(driver.rejected).toEqual([]);
	});

	it('splits a very large print into messages of at most 65536 characters', async () => {
		const driver = shared();
		const messages = await driver.run('System.out.print("é".repeat(1 << 20));');
		const texts = messages.flatMap((message) => (message.type === 'out' ? [message.text] : []));
		expect(texts.join('')).toBe('é'.repeat(1 << 20));
		expect(Math.max(...texts.map((text) => text.length))).toBeLessThanOrEqual(65536);
		expect(driver.rejected).toEqual([]);
	});

	it('does not cut an emoji in two between messages', async () => {
		const driver = shared();
		const messages = await driver.run('System.out.print("😀".repeat(100000));');
		const texts = messages.flatMap((message) => (message.type === 'out' ? [message.text] : []));
		expect(texts.join('')).toBe('😀'.repeat(100000));
		for (const text of texts)
			expect(text.codePointAt(text.length - 1)).not.toBeLessThan(0xdc00);
	});

	it('sends text soon after it is printed, while the block still runs', async () => {
		const driver = shared();
		const since = driver.messages.length;
		driver.send({
			type: 'run',
			id: 'slow',
			code: 'System.out.println("early");\nThread.sleep(1500);\nSystem.out.println("late");',
		});
		const started = Date.now();
		await driver.waitFor(
			(message) => message.type === 'out' && message.text === 'early\n',
			since,
		);
		expect(Date.now() - started).toBeLessThan(1400);
		await driver.waitFor((message) => message.type === 'done', since);
	});

	it('reads a 1 MiB block and answers', async () => {
		const driver = shared();
		const messages = await driver.run(`// ${'é'.repeat(1 << 20)}\n1 + 1`);
		expect(plainValuesOf(messages)).toEqual(['2']);
	});
});

describe('Java driver: runs', () => {
	it('counts the runs', async () => {
		const driver = await startReady();
		await driver.run('int x = 1;');
		const messages = await driver.run('x');
		expect(doneOf(messages)).toEqual([expect.objectContaining({ ok: true, n: 2 })]);
	});

	it('keeps working through twenty runs, each with its own number', async () => {
		const driver = await startReady();
		await driver.run('int total = 0;');
		for (let run = 2; run <= 20; run += 1) {
			const messages = await driver.run(
				`total += ${String(run)};\nSystem.out.print(total);\ntotal`,
			);
			const expected = (run * (run + 1)) / 2 - 1;
			expect(outOf(messages)).toBe(String(expected));
			expect(plainValuesOf(messages)).toEqual([String(expected)]);
			expect(doneOf(messages)).toEqual([expect.objectContaining({ ok: true, n: run })]);
		}
		expect(driver.rejected).toEqual([]);
	});
});
