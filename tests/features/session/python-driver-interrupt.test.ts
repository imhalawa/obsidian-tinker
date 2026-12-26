import { afterEach, describe, expect, it } from 'vitest';
import type { FromDriverMessage } from '../../../src/features/session';
import { startPythonDriver, type PythonDriver } from '../../support/python-driver';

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

const doneOf = (messages: readonly FromDriverMessage[]) =>
	messages.flatMap((message) => (message.type === 'done' ? [message] : []));

const errorOf = (messages: readonly FromDriverMessage[]) =>
	messages.flatMap((message) => (message.type === 'error' ? [message] : []));

/**
 * Starts a block and sends `interrupt` once the block says it runs: by an `out`
 * message with the word `started`, or by `need-input`. Returns what the driver
 * sent after the run message, up to the `done`.
 */
async function interruptWhenRunning(
	driver: PythonDriver,
	code: string,
	signals = 1,
): Promise<FromDriverMessage[]> {
	const since = driver.messages.length;
	const id = `run-${String(since)}`;
	driver.send({ type: 'run', id, code });
	await driver.waitFor(
		(message) =>
			(message.type === 'out' && message.text.includes('started')) ||
			message.type === 'need-input',
		since,
	);
	for (let count = 0; count < signals; count += 1) driver.send({ type: 'interrupt' });
	await driver.waitFor((message) => message.type === 'done' && message.id === id, since);
	return driver.messages.slice(since);
}

const LOOP = "print('started', flush=True)\nwhile True:\n    pass\n";

/** Every case: the block ends with a KeyboardInterrupt that points into the block.
 * The lines are where it may land: in a loop, the `while` line or its body, and after
 * a print that is already flushed, the print line or the line that waits. */
const blocks: readonly (readonly [string, string, readonly number[]])[] = [
	['a busy loop', `kept = 'yes'\n${LOOP}`, [3, 4]],
	[
		'time.sleep',
		"kept = 'yes'\nimport time\nprint('started', flush=True)\ntime.sleep(30)\n",
		[3, 4],
	],
	['a blocking input()', "kept = 'yes'\nname = input('Name? ')\n", [2]],
	[
		'a top-level await',
		"kept = 'yes'\nimport asyncio\nprint('started', flush=True)\nawait asyncio.sleep(30)\n",
		[3, 4],
	],
	[
		// A single C call such as sum(range(10**10)) only stops when it returns.
		// A generator runs Python code in every step, so the interrupt lands at once.
		'a long sum made of Python steps',
		"kept = 'yes'\nprint('started', flush=True)\nsum(i for i in range(10**10))\n",
		[2, 3],
	],
	[
		'a loop that prints all the time',
		"kept = 'yes'\nprint('started', flush=True)\nwhile True:\n    print('x' * 200)\n",
		[3, 4],
	],
];

describe('Python driver: interrupt', () => {
	it.each(blocks)('stops %s with a KeyboardInterrupt', async (_name, code, lines) => {
		const driver = await startReady();
		const started = Date.now();
		const messages = await interruptWhenRunning(driver, code);
		expect(Date.now() - started).toBeLessThan(8000);
		const [error] = errorOf(messages);
		expect(errorOf(messages)).toHaveLength(1);
		expect(error).toMatchObject({ kind: 'KeyboardInterrupt' });
		expect(lines).toContain(error?.line);
		expect(error?.text).toContain(`File "<block 1>", line ${String(error?.line)}`);
		expect(error?.text).toContain('KeyboardInterrupt');
		expect(doneOf(messages)).toEqual([
			expect.objectContaining({ id: expect.any(String) as string, ok: false, n: 1 }),
		]);
		expect(driver.rejected).toEqual([]);
	});

	it.each(blocks)(
		'keeps the variables after %s, and the next run counts on',
		async (_name, code) => {
			const driver = await startReady();
			await interruptWhenRunning(driver, code);
			const messages = await driver.run('kept');
			expect(valuesOf(messages)).toEqual([{ 'text/plain': "'yes'" }]);
			expect(doneOf(messages)).toEqual([expect.objectContaining({ ok: true, n: 2 })]);
		},
	);

	it('can stop run after run', async () => {
		const driver = await startReady();
		await interruptWhenRunning(driver, LOOP);
		await interruptWhenRunning(driver, LOOP);
		const messages = await interruptWhenRunning(driver, LOOP);
		expect(doneOf(messages)).toEqual([expect.objectContaining({ ok: false, n: 3 })]);
		expect(valuesOf(await driver.run('1 + 1'))).toEqual([{ 'text/plain': '2' }]);
	});

	it('does not leave a stopped await running in the next run', async () => {
		const driver = await startReady();
		await interruptWhenRunning(
			driver,
			"import asyncio\nprint('started', flush=True)\nawait asyncio.sleep(0.5)\nresumed = True\n",
		);
		const messages = await driver.run(
			"import asyncio\nawait asyncio.sleep(1)\n'resumed' in globals()",
		);
		expect(valuesOf(messages)).toEqual([{ 'text/plain': 'False' }]);
	});

	it('runs the finally blocks of the block', async () => {
		const driver = await startReady();
		const messages = await interruptWhenRunning(
			driver,
			"try:\n    print('started', flush=True)\n    while True:\n        pass\nfinally:\n    print('cleanup')\n",
		);
		const text = messages.flatMap((message) => (message.type === 'out' ? [message.text] : []));
		expect(text.join('')).toContain('cleanup');
	});

	it('lets the block catch the KeyboardInterrupt', async () => {
		const driver = await startReady();
		const messages = await interruptWhenRunning(
			driver,
			"try:\n    print('started', flush=True)\n    while True:\n        pass\nexcept KeyboardInterrupt:\n    caught = True\ncaught\n",
		);
		expect(errorOf(messages)).toEqual([]);
		expect(valuesOf(messages)).toEqual([{ 'text/plain': 'True' }]);
		expect(doneOf(messages)).toEqual([expect.objectContaining({ ok: true })]);
	});

	it('reads input() normally after an interrupted input()', async () => {
		const driver = await startReady();
		await interruptWhenRunning(driver, 'input()');
		const since = driver.messages.length;
		driver.send({ type: 'run', id: 'again', code: 'input()' });
		await driver.waitFor((message) => message.type === 'need-input', since);
		driver.send({ type: 'input', text: 'Ada' });
		const value = await driver.waitFor((message) => message.type === 'value', since);
		expect(value).toEqual({ type: 'value', bundle: { 'text/plain': "'Ada'" } });
	});

	it('does not break the protocol when it stops a loop that prints', async () => {
		const driver = await startReady();
		for (let round = 0; round < 5; round += 1) {
			await interruptWhenRunning(
				driver,
				"print('started', flush=True)\nwhile True:\n    print('y' * 1000)\n",
			);
		}
		expect(driver.rejected).toEqual([]);
		expect(valuesOf(await driver.run('1 + 1'))).toEqual([{ 'text/plain': '2' }]);
	});
});

describe('Python driver: interrupt with nothing to stop', () => {
	it('ignores an interrupt while no block runs', async () => {
		const driver = await startReady();
		const since = driver.messages.length;
		driver.send({ type: 'interrupt' });
		const messages = await driver.run('x = 1\nx + 1');
		expect(messages.map((message) => message.type)).toEqual(['value', 'done']);
		expect(driver.messages.slice(since).some((message) => message.type === 'error')).toBe(
			false,
		);
		expect(doneOf(messages)).toEqual([expect.objectContaining({ ok: true, n: 1 })]);
	});

	it('ignores an interrupt that comes just after a run ended', async () => {
		const driver = await startReady();
		await driver.run('1');
		driver.send({ type: 'interrupt' });
		const messages = await driver.run("import time\ntime.sleep(0.3)\n'fine'");
		expect(valuesOf(messages)).toEqual([{ 'text/plain': "'fine'" }]);
		expect(errorOf(messages)).toEqual([]);
	});

	it('survives interrupts in a row with nothing running', async () => {
		const driver = await startReady();
		for (let count = 0; count < 5; count += 1) driver.send({ type: 'interrupt' });
		expect(valuesOf(await driver.run('1 + 1'))).toEqual([{ 'text/plain': '2' }]);
		expect(driver.stderr()).toBe('');
	});

	it.skipIf(process.platform === 'win32')(
		'ignores a real SIGINT while no block runs',
		async () => {
			const driver = await startReady();
			driver.kill('SIGINT');
			driver.kill('SIGINT');
			expect(valuesOf(await driver.run('1 + 1'))).toEqual([{ 'text/plain': '2' }]);
			expect(driver.stderr()).toBe('');
		},
	);
});

describe('Python driver: interrupt and threads', () => {
	it('survives an interrupt while a thread of the block sleeps', async () => {
		const driver = await startReady();
		await driver.run(
			"import threading, time\nsleeper = threading.Thread(target=time.sleep, args=(2,), daemon=True)\nsleeper.start()\n'ok'",
		);
		driver.send({ type: 'interrupt' });
		const messages = await driver.run('sleeper.is_alive()');
		expect(valuesOf(messages)).toEqual([{ 'text/plain': 'True' }]);
		expect(errorOf(messages)).toEqual([]);
	});

	it('stops the block, not its thread, when the thread sleeps and the block is busy', async () => {
		const driver = await startReady();
		const messages = await interruptWhenRunning(
			driver,
			"import threading, time\nsleeper = threading.Thread(target=time.sleep, args=(5,), daemon=True)\nsleeper.start()\nprint('started', flush=True)\nwhile True:\n    pass\n",
		);
		expect(errorOf(messages)).toEqual([expect.objectContaining({ kind: 'KeyboardInterrupt' })]);
		expect(valuesOf(await driver.run('sleeper.is_alive()'))).toEqual([
			{ 'text/plain': 'True' },
		]);
	});

	it('does not end a thread that sleeps while the main thread waits for it', async () => {
		const driver = await startReady();
		const messages = await interruptWhenRunning(
			driver,
			"import threading, time\nsleeper = threading.Thread(target=time.sleep, args=(1,), daemon=True)\nsleeper.start()\nprint('started', flush=True)\nwhile sleeper.is_alive():\n    time.sleep(0.01)\n",
		);
		expect(errorOf(messages)).toEqual([expect.objectContaining({ kind: 'KeyboardInterrupt' })]);
		expect(valuesOf(await driver.run('1 + 1'))).toEqual([{ 'text/plain': '2' }]);
	});
});

describe('Python driver: two interrupts in a row', () => {
	it.each([
		['a busy loop', LOOP],
		['time.sleep', "import time\nprint('started', flush=True)\ntime.sleep(30)\n"],
		[
			'a block that cleans up slowly',
			"import time\ntry:\n    print('started', flush=True)\n    time.sleep(30)\nfinally:\n    time.sleep(0.2)\n",
		],
	])('keeps the driver alive after two interrupts at %s', async (_name, code) => {
		const driver = await startReady();
		const messages = await interruptWhenRunning(driver, code, 2);
		expect(doneOf(messages)).toEqual([expect.objectContaining({ ok: false })]);
		expect(valuesOf(await driver.run('1 + 1'))).toEqual([{ 'text/plain': '2' }]);
		const next = await interruptWhenRunning(driver, LOOP);
		expect(errorOf(next)).toEqual([expect.objectContaining({ kind: 'KeyboardInterrupt' })]);
	});
});

describe('Python driver: an interrupt that lands as a block ends', () => {
	it('survives an interrupt that lands before the end of the run is recorded', async () => {
		const driver = await startReady();
		// Makes the first look at `gate.stop` raise, as a signal arriving at that very point would.
		const done = await driver.run(
			'import gc, threading\n' +
				"gate = next(o for o in gc.get_objects() if type(o).__name__ == 'InterruptGate')\n" +
				'gate_type = type(gate)\n' +
				'real_stop = gate_type.stop\n' +
				'armed = [True]\n' +
				'def late_stop(self):\n' +
				'    if armed[0]:\n' +
				'        armed[0] = False\n' +
				'        raise KeyboardInterrupt\n' +
				'    return real_stop.__get__(self)\n' +
				'gate_type.stop = property(late_stop)\n',
		);
		expect(doneOf(done)).toHaveLength(1);
		// A signal that comes afterwards must find the gate shut.
		driver.send({ type: 'interrupt' });
		driver.send({ type: 'interrupt' });
		expect(valuesOf(await driver.run('1 + 1'))).toEqual([{ 'text/plain': '2' }]);
		await driver.run('gate_type.stop = real_stop');
		expect(driver.stderr()).toBe('');
	});

	it('survives 50 interrupts that race with tiny blocks', async () => {
		const driver = await startReady();
		for (let round = 0; round < 50; round += 1) {
			const since = driver.messages.length;
			const id = `race-${String(round)}`;
			driver.send({ type: 'run', id, code: 'x = 1' });
			// Spread the interrupts over the span of a tiny block.
			await new Promise((resolve) => setTimeout(resolve, (round % 5) * 0.4));
			driver.send({ type: 'interrupt' });
			await driver.waitFor((message) => message.type === 'done' && message.id === id, since);
		}
		expect(valuesOf(await driver.run('1 + 1'))).toEqual([{ 'text/plain': '2' }]);
		expect(driver.stderr()).toBe('');
	}, 30000);
});

describe('Python driver: an interrupted async block', () => {
	const BUSY =
		"async def busy():\n    print('started', flush=True)\n    while True:\n        pass\n\nawait busy()\n";

	it('has no task left with an exception nobody asked for', async () => {
		const driver = await startReady();
		const messages = await interruptWhenRunning(driver, BUSY);
		expect(errorOf(messages)).toEqual([expect.objectContaining({ kind: 'KeyboardInterrupt' })]);
		// A finished task whose exception was not retrieved makes asyncio print a complaint later.
		const later = await driver.run(
			'import asyncio, gc\n' +
				'True in [t._log_traceback for t in gc.get_objects() if isinstance(t, asyncio.Task) and t.done()]',
		);
		expect(valuesOf(later)).toEqual([{ 'text/plain': 'False' }]);
	});

	it('does not print a forgotten task error into a later block', async () => {
		const driver = await startReady();
		await interruptWhenRunning(driver, BUSY);
		const later = await driver.run(
			'import asyncio, gc\nawait asyncio.sleep(0)\ngc.collect()\ngc.collect()\n1 + 1',
		);
		const printed = later.flatMap((message) => (message.type === 'out' ? [message.text] : []));
		expect(printed.join('')).not.toContain('never retrieved');
		expect(valuesOf(later)).toEqual([{ 'text/plain': '2' }]);
	});
});
