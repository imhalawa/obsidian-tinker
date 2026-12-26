import { describe, expect, it } from 'vitest';
import type { FromDriverMessage } from '../../../src/features/session';
import { isAlive } from '../../support/is-alive';
import {
	doneOf,
	errorsOf,
	outOf,
	plainValuesOf,
	useJavaDrivers,
	type JavaDriver,
} from '../../support/java-driver';

const startReady = useJavaDrivers();

const LOST = 'Variables were lost; the session was restarted.';

async function remotePid(driver: JavaDriver): Promise<number> {
	const messages = await driver.run('ProcessHandle.current().pid()');
	return Number(plainValuesOf(messages)[0]);
}

async function waitUntil(done: () => boolean, milliseconds = 8000): Promise<void> {
	const deadline = Date.now() + milliseconds;
	while (!done()) {
		if (Date.now() > deadline) throw new Error('timed out');
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
}

/**
 * Runs `1 + 1` until the session answers, once its Java process has ended. The driver may learn
 * about the end a moment after the process is gone, so the first run can meet the end itself.
 */
async function runAfterTheEnd(driver: JavaDriver): Promise<FromDriverMessage[]> {
	const all: FromDriverMessage[] = [];
	for (let attempt = 0; attempt < 3; attempt += 1) {
		const messages = await driver.run('1 + 1');
		all.push(...messages);
		if (plainValuesOf(messages).length > 0) break;
	}
	return all;
}

const saidAboutTheEnd = (messages: readonly FromDriverMessage[]) =>
	outOf(messages, 'stderr') +
	errorsOf(messages)
		.map((error) => error.text)
		.join('\n');

describe('Java driver: System.exit', () => {
	it.each([
		['a number', 'System.exit(3);', 'The program called System.exit(3).'],
		['zero', 'System.exit(0);', 'The program called System.exit(0).'],
		['a negative number', 'System.exit( -1 );', 'The program called System.exit(-1).'],
		['a variable', 'int code = 2;\nSystem.exit(code);', 'The program called System.exit.'],
		['Runtime.exit', 'Runtime.getRuntime().exit(4);', 'The program called System.exit(4).'],
	])('ends the session with %s and restarts it', async (_name, code, text) => {
		const driver = await startReady();
		const messages = await driver.run(code);
		expect(errorsOf(messages)).toEqual([
			{
				type: 'error',
				kind: 'SystemExit',
				line: code.split('\n').length,
				text: `${text} ${LOST}`,
			},
		]);
		expect(doneOf(messages)).toEqual([expect.objectContaining({ ok: false, n: 1 })]);
	});

	it('loses the variables, keeps the default imports and starts counting again', async () => {
		const driver = await startReady();
		await driver.run('int x = 1;\nclass Dog {}');
		await driver.run('System.exit(2);');
		const lost = await driver.run('x');
		expect(errorsOf(lost)[0]).toMatchObject({ kind: 'CompileError' });
		expect(doneOf(lost)).toEqual([expect.objectContaining({ ok: false, n: 1 })]);
		const messages = await driver.run('List.of(1, 2).stream().map(n -> n * 2).toList()');
		expect(plainValuesOf(messages)).toEqual(['[2, 4]']);
		expect(doneOf(messages)).toEqual([expect.objectContaining({ ok: true, n: 2 })]);
	});

	it('sends the text printed before the exit, and the snippets before it ran', async () => {
		const driver = await startReady();
		const messages = await driver.run(
			'System.out.println("before");\nSystem.out.print("no newline");\nSystem.exit(1);',
		);
		expect(outOf(messages)).toBe('before\nno newline');
		expect(messages.slice(-2).map((message) => message.type)).toEqual(['error', 'done']);
	});

	it('does not run the snippets after the exit', async () => {
		const driver = await startReady();
		const messages = await driver.run('System.exit(1);\nSystem.out.println("after");');
		expect(outOf(messages)).toBe('');
	});

	it('finds the exit in a method of an earlier block', async () => {
		const driver = await startReady();
		await driver.run('void quit() { System.exit(5); }');
		const messages = await driver.run('quit();');
		expect(errorsOf(messages)[0]).toMatchObject({ kind: 'SystemExit', line: 1 });
		expect(errorsOf(messages)[0]?.text.endsWith(LOST)).toBe(true);
	});

	it('survives exit after exit', async () => {
		const driver = await startReady();
		for (let round = 0; round < 3; round += 1) {
			const messages = await driver.run('System.exit(1);');
			expect(errorsOf(messages)[0]).toMatchObject({ kind: 'SystemExit' });
		}
		expect(plainValuesOf(await driver.run('1 + 1'))).toEqual(['2']);
	});
});

describe('Java driver: a Java process that ends without System.exit', () => {
	it('restarts after Runtime.halt, and says what happened', async () => {
		const driver = await startReady();
		const messages = await driver.run('Runtime.getRuntime().halt(2);');
		expect(errorsOf(messages)[0]).toMatchObject({ kind: 'SystemExit', line: 1 });
		expect(errorsOf(messages)[0]?.text).toBe(
			`The Java process of the session ended, for example by Runtime.halt, by no memory left or by a kill. ${LOST}`,
		);
		expect(plainValuesOf(await driver.run('2 + 2'))).toEqual(['4']);
	});

	it('restarts when a thread of the block ends the program later', async () => {
		const driver = await startReady();
		const pid = await remotePid(driver);
		await driver.run(
			'int x = 1;\nnew Thread(() -> {\n    try { Thread.sleep(300); } catch (InterruptedException e) {}\n    System.exit(9);\n}).start();',
		);
		await waitUntil(() => !isAlive(pid));
		const messages = await runAfterTheEnd(driver);
		expect(saidAboutTheEnd(messages)).toMatch(/the Java process of the session ended/i);
		expect(plainValuesOf(messages)).toEqual(['2']);
		expect(doneOf(messages).at(-1)).toMatchObject({ ok: true, n: 1 });
	});

	it('restarts when the Java process is killed from outside', async () => {
		const driver = await startReady();
		const pid = await remotePid(driver);
		process.kill(pid, 'SIGKILL');
		await waitUntil(() => !isAlive(pid));
		const messages = await runAfterTheEnd(driver);
		expect(saidAboutTheEnd(messages)).toMatch(/the Java process of the session ended/i);
		expect(plainValuesOf(messages)).toEqual(['2']);
		expect(doneOf(messages).at(-1)).toMatchObject({ ok: true, n: 1 });
	});
});

describe('Java driver: code that does not stop', () => {
	it('restarts the session when an interrupt does not stop the code', async () => {
		const driver = await startReady();
		const since = driver.messages.length;
		driver.send({
			type: 'run',
			id: 'stuck',
			code: 'int kept = 1;\nSystem.out.println("started");\nwhile (true) { try { Thread.sleep(10); } catch (Throwable t) {} }',
		});
		await driver.waitFor(
			(message) => message.type === 'out' && message.text.includes('started'),
			since,
		);
		const asked = Date.now();
		driver.send({ type: 'interrupt' });
		await driver.waitFor((message) => message.type === 'done', since);
		expect(Date.now() - asked).toBeLessThan(9000);
		const [error] = errorsOf(driver.messages.slice(since));
		expect(error).toMatchObject({ kind: 'Interrupted', line: 3 });
		expect(error?.text).toBe(
			`Interrupted\n    at (block 1, line 3)\nThe code did not stop. ${LOST}`,
		);
		expect(plainValuesOf(await driver.run('1 + 1'))).toEqual(['2']);
	});

	it('restarts the session when the block waits for a lock that a thread holds', async () => {
		const driver = await startReady();
		const since = driver.messages.length;
		driver.send({
			type: 'run',
			id: 'locked',
			code: [
				'Object lock = new Object();',
				'var held = new CountDownLatch(1);',
				'var holder = new Thread(() -> { synchronized (lock) { held.countDown(); try { Thread.sleep(600000); } catch (Exception e) {} } });',
				'holder.start();',
				'held.await();',
				'System.out.println("started");',
				'synchronized (lock) { }',
			].join('\n'),
		});
		await driver.waitFor(
			(message) => message.type === 'out' && message.text.includes('started'),
			since,
		);
		driver.send({ type: 'interrupt' });
		await driver.waitFor((message) => message.type === 'done', since);
		expect(errorsOf(driver.messages.slice(since))[0]).toMatchObject({
			kind: 'Interrupted',
			line: 7,
		});
		expect(plainValuesOf(await driver.run('1 + 1'))).toEqual(['2']);
	});
});

describe('Java driver: when Tinker goes away', () => {
	it('ends the Java process of the session when Tinker closes the pipe', async () => {
		const driver = await startReady();
		const pid = await remotePid(driver);
		expect(isAlive(pid)).toBe(true);
		driver.closeInput();
		await driver.exited;
		await waitUntil(() => !isAlive(pid));
		expect(isAlive(pid)).toBe(false);
	});

	it('ends the Java process of the session when the driver is killed', async () => {
		const driver = await startReady();
		const pid = await remotePid(driver);
		driver.kill('SIGKILL');
		await driver.exited;
		await waitUntil(() => !isAlive(pid));
		expect(isAlive(pid)).toBe(false);
	});

	it('ends the Java process of the session when a block still runs and the pipe closes', async () => {
		const driver = await startReady();
		const pid = await remotePid(driver);
		const since = driver.messages.length;
		driver.send({
			type: 'run',
			id: 'spin',
			code: 'System.out.println("started");\nwhile (true) {}',
		});
		await driver.waitFor(
			(message) => message.type === 'out' && message.text.includes('started'),
			since,
		);
		driver.closeInput();
		await driver.exited;
		await waitUntil(() => !isAlive(pid));
		expect(isAlive(pid)).toBe(false);
	});
});

describe('Java driver: when Tinker crashes', () => {
	const WAIT_FOR_START = 'System.out.println("started");';
	// Each state is one where the Java process of the session does not end by itself
	// when its connection to the driver breaks.
	it.each([
		['a busy loop', `${WAIT_FOR_START}\nwhile (true) {}`],
		[
			'a busy thread of the block',
			`new Thread(() -> { while (true) {} }).start();\n${WAIT_FOR_START}`,
		],
		[
			'a shutdown hook that never ends',
			`Runtime.getRuntime().addShutdownHook(new Thread(() -> { while (true) {} }));\n${WAIT_FOR_START}`,
		],
		[
			'a lock that a thread holds',
			[
				'Object lock = new Object();',
				'var held = new CountDownLatch(1);',
				'var holder = new Thread(() -> { synchronized (lock) { held.countDown(); try { Thread.sleep(600000); } catch (Exception e) {} } });',
				'holder.start();',
				'held.await();',
				WAIT_FOR_START,
				'synchronized (lock) { }',
			].join('\n'),
		],
	])(
		'leaves no Java process of the session behind with %s',
		async (_name, code) => {
			const driver = await startReady();
			const pid = await remotePid(driver);
			const since = driver.messages.length;
			driver.send({ type: 'run', id: 'crash', code });
			await driver.waitFor(
				(message) => message.type === 'out' && message.text.includes('started'),
				since,
			);
			driver.kill('SIGKILL');
			await driver.exited;
			try {
				await waitUntil(() => !isAlive(pid), 3000);
			} finally {
				if (isAlive(pid)) process.kill(pid, 'SIGKILL');
			}
			expect(isAlive(pid)).toBe(false);
		},
		20000,
	);

	it('restarts and still says done when a saved method waits and the block calls System.exit', async () => {
		const driver = await startReady();
		const messages = await driver.run('void later() { missing(); }\nSystem.exit(1);');
		expect(doneOf(messages)).toHaveLength(1);
		expect(driver.rejected).toEqual([]);
		const after = await runAfterTheEnd(driver);
		expect(plainValuesOf(after)).toEqual(['2']);
	});
});
