import { mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { FromDriverMessage } from '../../../src/features/session';
import { driverPath, startPythonDriver, type PythonDriver } from '../../support/python-driver';

const started: PythonDriver[] = [];
afterEach(async () => {
	await Promise.all(started.splice(0).map((driver) => driver.stop()));
});

async function startReady(): Promise<PythonDriver> {
	const driver = startPythonDriver();
	started.push(driver);
	await driver.waitFor((message) => message.type === 'ready');
	return driver;
}

const valuesOf = (messages: readonly FromDriverMessage[]) =>
	messages.flatMap((message) => (message.type === 'value' ? [message.bundle] : []));

describe('Python driver: running blocks', () => {
	it('says ready once it started', async () => {
		const driver = await startReady();
		expect(driver.messages).toEqual([{ type: 'ready' }]);
	});

	it('keeps variables, functions, classes and imports for the next run', async () => {
		const driver = await startReady();
		await driver.run(
			'import math\nx = 41\ndef inc(n):\n    return n + 1\nclass Box:\n    size = 3\n',
		);
		const messages = await driver.run('inc(x), math.floor(2.5), Box.size');
		expect(valuesOf(messages)).toEqual([{ 'text/plain': '(42, 2, 3)' }]);
	});

	it('sends the value of the last expression as plain text', async () => {
		const driver = await startReady();
		const messages = await driver.run("x = 'a'\nx * 2");
		expect(valuesOf(messages)).toEqual([{ 'text/plain': "'aa'" }]);
	});

	it.each(['x = 1', 'None', 'print("hi")'])('sends no value for `%s`', async (code) => {
		const driver = await startReady();
		const messages = await driver.run(code);
		expect(valuesOf(messages)).toEqual([]);
	});

	it('hides the value when the block ends with a semicolon', async () => {
		const driver = await startReady();
		const messages = await driver.run('1 + 1;  # quiet');
		expect(valuesOf(messages)).toEqual([]);
	});

	it('imports from the working folder first, not from the driver folder', async () => {
		const driver = await startReady();
		const messages = await driver.run('import sys\nsys.path[0]');
		expect(valuesOf(messages)).toEqual([{ 'text/plain': "''" }]);
	});

	// Symlinks need privileges on Windows, so this case runs on other systems only.
	it.skipIf(process.platform === 'win32')(
		'imports from the working folder first when the driver runs through a symlink',
		async () => {
			const folder = mkdtempSync(join(tmpdir(), 'tinker-driver-'));
			try {
				const link = join(folder, 'driver.py');
				symlinkSync(driverPath, link);
				const driver = startPythonDriver(link);
				started.push(driver);
				await driver.waitFor((message) => message.type === 'ready');
				const messages = await driver.run('import sys\nsys.path[0]');
				expect(valuesOf(messages)).toEqual([{ 'text/plain': "''" }]);
			} finally {
				await Promise.all(started.splice(0).map((driver) => driver.stop()));
				rmSync(folder, { recursive: true, force: true });
			}
		},
	);

	it('keeps the last value in an underscore', async () => {
		const driver = await startReady();
		await driver.run('5');
		const messages = await driver.run('_ + 1');
		expect(valuesOf(messages)).toEqual([{ 'text/plain': '6' }]);
	});
});

describe('Python driver: top-level await', () => {
	it('awaits at the top level and shows the value', async () => {
		const driver = await startReady();
		const messages = await driver.run('import asyncio\nawait asyncio.sleep(0, 5)');
		expect(valuesOf(messages)).toEqual([{ 'text/plain': '5' }]);
	});

	it('runs every await in the same event loop', async () => {
		const driver = await startReady();
		await driver.run(
			'import asyncio\nawait asyncio.sleep(0)\nloop = asyncio.get_running_loop()',
		);
		const messages = await driver.run(
			'await asyncio.sleep(0)\nasyncio.get_running_loop() is loop',
		);
		expect(valuesOf(messages)).toEqual([{ 'text/plain': 'True' }]);
	});

	it('does not treat a returned coroutine as an await', async () => {
		const driver = await startReady();
		const messages = await driver.run(
			'async def f():\n    return 1\nc = f()\ntype(c).__name__',
		);
		expect(valuesOf(messages)).toEqual([{ 'text/plain': "'coroutine'" }]);
	});
});

describe('Python driver: done', () => {
	it('ends every run with its id, ok, a counter and the time', async () => {
		const driver = await startReady();
		const first = await driver.run('1');
		const second = await driver.run('1 / 0');
		const third = await driver.run('x = 1');
		const doneOf = (messages: readonly FromDriverMessage[]) =>
			messages.flatMap((message) => (message.type === 'done' ? [message] : []));
		const dones = [...doneOf(first), ...doneOf(second), ...doneOf(third)];
		expect(dones.map(({ id, ok, n }) => ({ id, ok, n }))).toEqual([
			{ id: 'run-1', ok: true, n: 1 },
			{ id: 'run-2', ok: false, n: 2 },
			{ id: 'run-3', ok: true, n: 3 },
		]);
		expect(dones.every(({ ms }) => Number.isInteger(ms) && (ms ?? -1) >= 0)).toBe(true);
	});
});

describe('Python driver: errors', () => {
	it('reports a runtime error with the block line and a readable traceback', async () => {
		const driver = await startReady();
		const messages = await driver.run('x = 1\n\ndef boom():\n    return 1 / 0\n\nboom()');
		const error = messages.find((message) => message.type === 'error');
		expect(error).toMatchObject({ type: 'error', kind: 'ZeroDivisionError', line: 4 });
		const text = error?.type === 'error' ? error.text : '';
		expect(text).toContain('Traceback (most recent call last):');
		expect(text).toContain('File "<block 1>", line 6, in <module>');
		expect(text).toContain('File "<block 1>", line 4, in boom');
		expect(text).toContain('    return 1 / 0');
		expect(text).toContain('ZeroDivisionError: division by zero');
		expect(messages.at(-1)).toMatchObject({ type: 'done', ok: false });
	});

	it('numbers lines only by \\n, \\r\\n and \\r, even after other line separators in a string', async () => {
		const driver = await startReady();
		const messages = await driver.run('s = "a\u2028b\fc\u0085d"\n\nraise ValueError("bad")');
		const error = messages.find((message) => message.type === 'error');
		expect(error).toMatchObject({ kind: 'ValueError', line: 3 });
		const text = error?.type === 'error' ? error.text : '';
		expect(text).toContain('File "<block 1>", line 3, in <module>');
		expect(text).toContain('    raise ValueError("bad")');
	});

	it('hides the driver frames', async () => {
		const driver = await startReady();
		const messages = await driver.run('1 / 0');
		const error = messages.find((message) => message.type === 'error');
		const text = error?.type === 'error' ? error.text : '';
		expect(text).not.toContain('python-driver.py');
		expect(text.match(/File "/g)).toHaveLength(1);
	});

	it('hides the driver frames of an error raised after an await', async () => {
		const driver = await startReady();
		const messages = await driver.run('import asyncio\nawait asyncio.sleep(0)\n1 / 0');
		const error = messages.find((message) => message.type === 'error');
		expect(error).toMatchObject({ kind: 'ZeroDivisionError', line: 3 });
		const text = error?.type === 'error' ? error.text : '';
		expect(text).not.toContain('python-driver.py');
		expect(text).not.toContain('asyncio');
	});

	it('numbers lines from the top of the block, and names the earlier block of a function', async () => {
		const driver = await startReady();
		await driver.run("def f():\n    raise ValueError('bad')");
		const messages = await driver.run('\n\nf()');
		const error = messages.find((message) => message.type === 'error');
		expect(error).toMatchObject({ kind: 'ValueError', line: 3 });
		const text = error?.type === 'error' ? error.text : '';
		expect(text).toContain('File "<block 2>", line 3, in <module>');
		expect(text).toContain('File "<block 1>", line 2, in f');
	});

	it('gives the line of a syntax error', async () => {
		const driver = await startReady();
		const messages = await driver.run('a = 1\nb = = 2\nc = 3');
		const error = messages.find((message) => message.type === 'error');
		expect(error).toMatchObject({ type: 'error', kind: 'SyntaxError', line: 2 });
		const text = error?.type === 'error' ? error.text : '';
		expect(text).toContain('File "<block 1>", line 2');
		expect(text).toContain('b = = 2');
		expect(messages.at(-1)).toMatchObject({ type: 'done', ok: false });
	});

	it('runs nothing of a block that does not compile', async () => {
		const driver = await startReady();
		await driver.run('first = 1\nb = = 2');
		const messages = await driver.run('first');
		expect(messages.find((message) => message.type === 'error')).toMatchObject({
			kind: 'NameError',
		});
	});

	it('keeps the session and its variables alive after an error', async () => {
		const driver = await startReady();
		await driver.run('x = 41');
		await driver.run('1 / 0');
		const messages = await driver.run('x + 1');
		expect(valuesOf(messages)).toEqual([{ 'text/plain': '42' }]);
	});

	it.each([['import sys\nsys.exit(3)'], ['exit()'], ['quit()'], ['raise SystemExit']])(
		'reports `%s` as an error and keeps the state',
		async (code) => {
			const driver = await startReady();
			await driver.run('x = 41');
			const messages = await driver.run(code);
			expect(messages.find((message) => message.type === 'error')).toMatchObject({
				kind: 'SystemExit',
			});
			expect(messages.at(-1)).toMatchObject({ type: 'done', ok: false });
			expect(valuesOf(await driver.run('x'))).toEqual([{ 'text/plain': '41' }]);
		},
	);
});

const outputOf = (messages: readonly FromDriverMessage[]) =>
	messages.flatMap((message) =>
		message.type === 'out' ? [[message.stream, message.text] as const] : [],
	);

describe('Python driver: output', () => {
	it('sends what the code prints, in order across both streams', async () => {
		const driver = await startReady();
		const messages = await driver.run(
			"import sys\nprint('a')\nprint('b', file=sys.stderr)\nprint('c')",
		);
		expect(outputOf(messages)).toEqual([
			['stdout', 'a\n'],
			['stderr', 'b\n'],
			['stdout', 'c\n'],
		]);
		expect(driver.rejected).toEqual([]);
	});

	it('does not lose a partial line at the end of a run', async () => {
		const driver = await startReady();
		const messages = await driver.run("print('no newline', end='')");
		expect(outputOf(messages)).toEqual([['stdout', 'no newline']]);
	});

	it('sends output before the value and the end of the run', async () => {
		const driver = await startReady();
		const messages = await driver.run("print('shown first')\n1 + 1");
		expect(messages.map((message) => message.type)).toEqual(['out', 'value', 'done']);
	});

	it('shows output while the block still runs', async () => {
		const driver = await startReady();
		const since = driver.messages.length;
		driver.send({
			type: 'run',
			id: 'slow',
			code: "import time\nprint('early')\ntime.sleep(1.5)",
		});
		await driver.waitFor((message) => message.type === 'out', since);
		expect(driver.messages.some((message) => message.type === 'done')).toBe(false);
		await driver.waitFor((message) => message.type === 'done', since);
	});

	it('groups many small prints into a few messages without losing text', async () => {
		const driver = await startReady();
		const messages = await driver.run("for i in range(100000):\n    print('line')");
		const out = outputOf(messages);
		expect(out.length).toBeLessThan(100);
		expect(out.map(([, text]) => text).join('')).toBe('line\n'.repeat(100000));
	});

	it('keeps text that looks like a protocol message as plain output', async () => {
		const driver = await startReady();
		const messages = await driver.run('print(\'{"type":"done","ok":true}\')');
		expect(outputOf(messages)).toEqual([['stdout', '{"type":"done","ok":true}\n']]);
		expect(messages.filter((message) => message.type === 'done')).toHaveLength(1);
	});

	it('carries any text through, whatever the console encoding', async () => {
		const driver = await startReady();
		const messages = await driver.run("print('h\u00e9llo \u2713 \u{1F600} \u2028')");
		expect(outputOf(messages)).toEqual([['stdout', 'h\u00e9llo \u2713 \u{1F600} \u2028\n']]);
	});

	it('cuts a value that is too long to send', async () => {
		const driver = await startReady();
		const messages = await driver.run("'x' * 600000");
		const bundle = valuesOf(messages)[0];
		expect(bundle?.['text/plain']).toContain('clipped, 100002 more characters');
		expect(driver.rejected).toEqual([]);
	});
});

describe('Python driver: input', () => {
	it('asks Tinker for a line and returns it from input()', async () => {
		const driver = await startReady();
		const since = driver.messages.length;
		driver.send({
			type: 'run',
			id: 'ask',
			code: "name = input('Name? ')\nprint('hi', name)",
		});
		await driver.waitFor((message) => message.type === 'need-input', since);
		expect(outputOf(driver.messages.slice(since))).toEqual([['stdout', 'Name? ']]);
		driver.send({ type: 'input', text: 'Ada' });
		await driver.waitFor((message) => message.type === 'done', since);
		expect(outputOf(driver.messages.slice(since))).toEqual([
			['stdout', 'Name? '],
			['stdout', 'hi Ada\n'],
		]);
	});

	it('reads lines from sys.stdin too', async () => {
		const driver = await startReady();
		const since = driver.messages.length;
		driver.send({ type: 'run', id: 'ask', code: 'import sys\nsys.stdin.readline()' });
		await driver.waitFor((message) => message.type === 'need-input', since);
		driver.send({ type: 'input', text: 'one' });
		const value = await driver.waitFor((message) => message.type === 'value', since);
		expect(value).toEqual({ type: 'value', bundle: { 'text/plain': "'one\\n'" } });
	});

	it('raises EOFError in input() after end-input', async () => {
		const driver = await startReady();
		const since = driver.messages.length;
		driver.send({
			type: 'run',
			id: 'eof',
			code: "try:\n    input()\nexcept EOFError:\n    print('eof')",
		});
		await driver.waitFor((message) => message.type === 'need-input', since);
		driver.send({ type: 'end-input' });
		await driver.waitFor((message) => message.type === 'done', since);
		expect(outputOf(driver.messages.slice(since))).toEqual([['stdout', 'eof\n']]);
	});

	it('reports an unhandled EOFError and stays alive', async () => {
		const driver = await startReady();
		const since = driver.messages.length;
		driver.send({ type: 'run', id: 'eof', code: 'input()' });
		await driver.waitFor((message) => message.type === 'need-input', since);
		driver.send({ type: 'end-input' });
		await driver.waitFor((message) => message.type === 'done', since);
		expect(
			driver.messages.slice(since).find((message) => message.type === 'error'),
		).toMatchObject({
			kind: 'EOFError',
		});
		expect(valuesOf(await driver.run('1 + 1'))).toEqual([{ 'text/plain': '2' }]);
	});
});

describe('Python driver: help', () => {
	const defineAdd = 'def add(a, b):\n    """Add two numbers."""\n    return a + b\n';

	it('answers name? with the signature and the docstring', async () => {
		const driver = await startReady();
		await driver.run(defineAdd);
		const messages = await driver.run('add?');
		const text = valuesOf(messages)[0]?.['text/plain'] ?? '';
		expect(text).toContain('Signature: add(a, b)');
		expect(text).toContain('Add two numbers.');
		expect(text).not.toContain('return a + b');
		expect(messages.at(-1)).toMatchObject({ type: 'done', ok: true });
	});

	it('answers name?? with the source too', async () => {
		const driver = await startReady();
		await driver.run(defineAdd);
		const text = valuesOf(await driver.run('add??'))[0]?.['text/plain'] ?? '';
		expect(text).toContain('Add two numbers.');
		expect(text).toContain('return a + b');
	});

	it('answers for a module member and for a value', async () => {
		const driver = await startReady();
		const messages = await driver.run('import math\nx = 3\nmath.floor?');
		expect(valuesOf(messages)[0]?.['text/plain']).toContain('floor');
		const value = valuesOf(await driver.run('x?'))[0]?.['text/plain'] ?? '';
		expect(value).toContain('Type: int');
	});

	it('runs the lines before the question first', async () => {
		const driver = await startReady();
		const messages = await driver.run('y = 5\ny?');
		expect(valuesOf(messages)[0]?.['text/plain']).toContain('Type: int');
		expect(valuesOf(await driver.run('y'))).toEqual([{ 'text/plain': '5' }]);
	});

	it('reports an unknown name as an error on its own line', async () => {
		const driver = await startReady();
		const messages = await driver.run('1\nmissing?');
		expect(messages.find((message) => message.type === 'error')).toMatchObject({
			kind: 'NameError',
			line: 2,
		});
	});

	it.each([
		['a b?', 'SyntaxError'],
		['x = 1?', 'SyntaxError'],
		['  x?', 'IndentationError'],
	])('keeps the syntax error for `%s`', async (code, kind) => {
		const driver = await startReady();
		const messages = await driver.run(code);
		expect(messages.find((message) => message.type === 'error')).toMatchObject({ kind });
	});
});

describe('Python driver: protocol', () => {
	it('ignores lines that are not messages and says so on stderr', async () => {
		const driver = await startReady();
		driver.sendRaw('not json\n');
		driver.sendRaw('[1, 2]\n');
		driver.sendRaw('{"type": 5}\n');
		driver.sendRaw('\n');
		const messages = await driver.run('1 + 1');
		expect(valuesOf(messages)).toEqual([{ 'text/plain': '2' }]);
		expect(driver.stderr().match(/ignored/g)).toHaveLength(3);
	});

	it('ignores a run without code and a message it does not know', async () => {
		const driver = await startReady();
		driver.sendRaw('{"type":"run","id":"a"}\n');
		driver.sendRaw('{"type":"nope"}\n');
		const messages = await driver.run('2');
		expect(valuesOf(messages)).toEqual([{ 'text/plain': '2' }]);
		expect(driver.messages.filter((message) => message.type === 'done')).toHaveLength(1);
		expect(driver.stderr().match(/ignored/g)).toHaveLength(2);
	});

	it('flushes output and ends with exit code 0 when Tinker closes the pipe', async () => {
		const driver = await startReady();
		await driver.run("import threading\nthreading.Timer(0.01, lambda: print('late')).start()");
		driver.closeInput();
		expect(await driver.exited).toBe(0);
		expect(outputOf(driver.messages)).toContainEqual(['stdout', 'late\n']);
		expect(driver.rejected).toEqual([]);
	});

	it('exits when Tinker closes the pipe even if a block left a thread running', async () => {
		const driver = await startReady();
		await driver.run(
			'import threading, time\nthreading.Thread(target=time.sleep, args=(30,)).start()',
		);
		driver.closeInput();
		const outcome = await Promise.race([
			driver.exited,
			new Promise<string>((resolve) => setTimeout(() => resolve('hung'), 5000)),
		]);
		expect(outcome).toBe(0);
	}, 10000);
});
