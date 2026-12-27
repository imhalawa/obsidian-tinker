import { describe, expect, it } from 'vitest';
import type { FromDriverMessage } from '../../../src/features/session';
import {
	doneOf,
	errorsOf,
	outOf,
	plainValuesOf,
	useJavaDrivers,
	type JavaDriver,
} from '../../support/java-driver';

const startReady = useJavaDrivers();

/**
 * Starts a block and sends `interrupt` once the block says it runs: by an `out`
 * message with the word `started`, or by `need-input`. Returns what the driver
 * sent after the run message, up to the `done`.
 */
async function interruptWhenRunning(
	driver: JavaDriver,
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

const LOOP = 'int kept = 7;\nSystem.out.println("started");\nwhile (true) {}';

const DEADLOCK = [
	'int kept = 7;',
	'Object a = new Object();',
	'Object b = new Object(); var bothHold = new CountDownLatch(2);',
	'void meet() { bothHold.countDown(); try { bothHold.await(); } catch (InterruptedException e) {} }',
	'var first = new Thread(() -> { synchronized (a) { meet(); synchronized (b) {} } });',
	'var second = new Thread(() -> { synchronized (b) { meet(); synchronized (a) {} } });',
	'first.start();',
	'second.start();',
	'System.out.println("started");',
	'first.join();',
	'second.join();',
].join('\n');

const THREADS_LEFT =
	'Some threads started by this block are still running (for example a deadlock). Restart the session to clear them.';

/** Every case: the block ends with an `Interrupted` error that points into the block. */
const blocks: readonly (readonly [string, string, readonly number[]])[] = [
	['an endless loop', LOOP, [2, 3]],
	['Thread.sleep', 'int kept = 7;\nSystem.out.println("started");\nThread.sleep(30000);', [3]],
	[
		'a blocking Scanner read',
		'int kept = 7;\nvar line = new Scanner(System.in).nextLine();',
		[2],
	],
	[
		'a blocking BufferedReader read',
		'int kept = 7;\nnew BufferedReader(new InputStreamReader(System.in)).readLine();',
		[2],
	],
	['two threads that wait for each other', DEADLOCK, [9, 10, 11]],
	[
		'a long stream pipeline',
		'int kept = 7;\nSystem.out.println("started");\nLongStream.rangeClosed(1, Long.MAX_VALUE).filter(x -> x % 7 == 3).sum();',
		[3],
	],
	[
		'a loop that prints all the time',
		'int kept = 7;\nSystem.out.println("started");\nwhile (true) System.out.println("x".repeat(200));',
		[3],
	],
	[
		'a wait that nobody ends',
		'int kept = 7;\nSystem.out.println("started");\nnew CountDownLatch(1).await();',
		[3],
	],
	[
		'a queue that stays empty',
		'int kept = 7;\nSystem.out.println("started");\nnew LinkedBlockingQueue<String>().take();',
		[3],
	],
	[
		'a parallel stream',
		'int kept = 7;\nSystem.out.println("started");\nIntStream.range(0, Integer.MAX_VALUE).parallel().map(x -> x * 2).sum();',
		[3],
	],
];

describe('Java driver: interrupt', () => {
	it.each(blocks)('stops %s with an Interrupted error', async (_name, code, lines) => {
		const driver = await startReady();
		const started = Date.now();
		const messages = await interruptWhenRunning(driver, code);
		expect(Date.now() - started).toBeLessThan(8000);
		const [error] = errorsOf(messages);
		expect(errorsOf(messages)).toHaveLength(1);
		expect(error).toMatchObject({ kind: 'Interrupted' });
		expect(lines).toContain(error?.line);
		expect(error?.text).toContain(`at (block 1, line ${String(error?.line)})`);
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
			expect(plainValuesOf(messages)).toEqual(['7']);
			expect(doneOf(messages)).toEqual([expect.objectContaining({ ok: true, n: 2 })]);
		},
	);

	it('stops a loop that prints all the time even when nobody reads the output for a while', async () => {
		const driver = await startReady();
		const since = driver.messages.length;
		const id = `run-${String(since)}`;
		driver.send({
			type: 'run',
			id,
			code: 'int kept = 7;\nSystem.out.println("started");\nwhile (true) System.out.println("x".repeat(200));',
		});
		await driver.waitFor(
			(message) => message.type === 'out' && message.text.includes('started'),
			since,
		);
		driver.pauseReading();
		driver.send({ type: 'interrupt' });
		// Longer than the 5 s (KILL_AFTER in the driver) after which it ends a process that does not stop.
		await new Promise((resolve) => setTimeout(resolve, 7000));
		driver.resumeReading();
		await driver.waitFor((message) => message.type === 'done' && message.id === id, since);
		const messages = driver.messages.slice(since);
		expect(errorsOf(messages)).toEqual([
			expect.objectContaining({ kind: 'Interrupted', line: 3 }) as unknown,
		]);
		expect(errorsOf(messages)[0]?.text).not.toContain('Variables were lost');
		expect(plainValuesOf(await driver.run('kept'))).toEqual(['7']);
	}, 40_000);

	it('does not run the snippets after the one that was stopped', async () => {
		const driver = await startReady();
		const messages = await interruptWhenRunning(
			driver,
			'System.out.println("started");\nwhile (true) {}\nSystem.out.println("after");',
		);
		expect(outOf(messages)).toBe('started\n');
	});

	it('sends the text printed before the interrupt, before the error', async () => {
		const driver = await startReady();
		const messages = await interruptWhenRunning(
			driver,
			'System.out.println("started");\nSystem.out.print("no newline");\nwhile (true) {}',
		);
		expect(outOf(messages)).toBe('started\nno newline');
		expect(messages.slice(-2).map((message) => message.type)).toEqual(['error', 'done']);
		expect(messages.slice(0, -2).every((message) => message.type === 'out')).toBe(true);
	});

	it('can stop run after run', async () => {
		const driver = await startReady();
		await interruptWhenRunning(driver, LOOP);
		await interruptWhenRunning(driver, 'System.out.println("started");\nwhile (true) {}');
		const messages = await interruptWhenRunning(
			driver,
			'System.out.println("started");\nwhile (true) {}',
		);
		expect(doneOf(messages)).toEqual([expect.objectContaining({ ok: false, n: 3 })]);
		expect(plainValuesOf(await driver.run('1 + 1'))).toEqual(['2']);
	});

	it('reads input again after a read was interrupted', async () => {
		const driver = await startReady();
		await interruptWhenRunning(driver, 'new Scanner(System.in).nextLine();');
		const since = driver.messages.length;
		driver.send({ type: 'run', id: 'again', code: 'new Scanner(System.in).nextLine()' });
		await driver.waitFor((message) => message.type === 'need-input', since);
		driver.send({ type: 'input', text: 'still works' });
		await driver.waitFor((message) => message.type === 'done', since);
		expect(plainValuesOf(driver.messages.slice(since))).toEqual(['"still works"']);
	});

	it('stops with two interrupt messages in a row, and the run after it is clean', async () => {
		const driver = await startReady();
		const messages = await interruptWhenRunning(driver, LOOP, 2);
		expect(errorsOf(messages)).toHaveLength(1);
		const next = await driver.run('"fine"');
		expect(errorsOf(next)).toEqual([]);
		expect(plainValuesOf(next)).toEqual(['"fine"']);
	});

	it('ignores an interrupt when nothing runs', async () => {
		const driver = await startReady();
		driver.send({ type: 'interrupt' });
		const messages = await driver.run('int x = 1;\nx + 1');
		expect(errorsOf(messages)).toEqual([]);
		expect(plainValuesOf(messages)).toEqual(['2']);
	});

	it('stops a method that was defined in an earlier block', async () => {
		const driver = await startReady();
		await driver.run('void spin() { while (true) {} }');
		const messages = await interruptWhenRunning(
			driver,
			'System.out.println("started");\nspin();',
		);
		expect(errorsOf(messages)[0]).toMatchObject({ kind: 'Interrupted', line: 2 });
		expect(plainValuesOf(await driver.run('1 + 2'))).toEqual(['3']);
	});
});

describe('Java driver: threads left behind by an interrupted block', () => {
	it('says so after a deadlock, in the text of the error', async () => {
		const driver = await startReady();
		const messages = await interruptWhenRunning(driver, DEADLOCK);
		const [error] = errorsOf(messages);
		expect(error?.text).toMatch(/^Interrupted\n {4}at \(block 1, line 1[01]\)\n/);
		expect(error?.text.endsWith(`\n${THREADS_LEFT}`)).toBe(true);
	});

	it.each([
		['an endless loop', LOOP],
		[
			'a parallel stream',
			'System.out.println("started");\nIntStream.range(0, Integer.MAX_VALUE).parallel().map(x -> x * 2).sum();',
		],
	])('says nothing about threads after %s', async (_name, code) => {
		const driver = await startReady();
		const messages = await interruptWhenRunning(driver, code);
		expect(errorsOf(messages)[0]?.text).not.toContain('threads');
	});

	it('does not count a thread of an earlier block', async () => {
		const driver = await startReady();
		await driver.run(
			'var earlier = new Thread(() -> { try { Thread.sleep(600000); } catch (InterruptedException e) {} });\nearlier.setDaemon(true);\nearlier.start();',
		);
		const messages = await interruptWhenRunning(driver, LOOP);
		expect(errorsOf(messages)[0]?.text).not.toContain('threads');
	});

	it('keeps working after the note', async () => {
		const driver = await startReady();
		await interruptWhenRunning(driver, DEADLOCK);
		expect(plainValuesOf(await driver.run('kept'))).toEqual(['7']);
	});
});
