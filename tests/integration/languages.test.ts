import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { defaultLanguages, findLanguage } from '../../src/features/language-map';
import { OutputLog } from '../../src/features/output-log';
import { startRun } from '../../src/features/runner';

/** These tests need a JDK (25 for compact files), Python and Go on the PATH. CI installs them. */
let tempRoot = '';
beforeAll(async () => {
	tempRoot = await mkdtemp(join(tmpdir(), 'tinker-lang-'));
});
afterAll(async () => {
	await rm(tempRoot, { recursive: true, force: true });
});

function begin(language: string, code: string) {
	const entry = findLanguage(defaultLanguages(process.platform), language);
	if (!entry) throw new Error(`no default language ${language}`);
	const log = new OutputLog(100000);
	const run = startRun(
		{ entry, code, workingDirectory: tempRoot, tempRoot },
		{ onOutput: (stream, text) => log.write(stream, text) },
	);
	return { run, log };
}

const lines = (log: OutputLog, stream: string) =>
	log
		.lines()
		.filter((line) => line.stream === stream)
		.map((line) => line.text)
		.filter((text) => !text.startsWith('Picked up'));

describe('Java', () => {
	it('runs a class', async () => {
		const { run, log } = begin(
			'java',
			'public class Hi { public static void main(String[] a) { System.out.println("hi"); } }',
		);
		expect(await run.result).toMatchObject({ kind: 'exited', exitCode: 0 });
		expect(lines(log, 'stdout')).toEqual(['hi']);
	});

	it('runs a compact source file with no class', async () => {
		const { run, log } = begin('java', 'void main() { IO.println("compact"); }');
		expect(await run.result).toMatchObject({ kind: 'exited', exitCode: 0 });
		expect(lines(log, 'stdout')).toEqual(['compact']);
	});

	it('reports a compile error on stderr with a failing exit code', async () => {
		const { run, log } = begin('java', 'public class Bad { void f() { int x = "a"; } }');
		const result = await run.result;
		expect(result).toMatchObject({ kind: 'exited', exitCode: 1 });
		expect(lines(log, 'stderr').join('\n')).toContain('incompatible types');
	});

	it('answers a Scanner prompt that has no newline', async () => {
		const code =
			'import java.util.Scanner; public class Ask { public static void main(String[] a) { System.out.print("name? "); System.out.println("hi " + new Scanner(System.in).nextLine()); } }';
		const { run, log } = begin('java', code);
		while (!log.endsWithPartialLine()) await new Promise((resolve) => setTimeout(resolve, 50));
		expect(lines(log, 'stdout')).toEqual(['name? ']);
		run.writeInput('Mo\n');
		await run.result;
		expect(lines(log, 'stdout')).toEqual(['name? hi Mo']);
	});

	it('keeps lines whole when many threads print at once', async () => {
		const code = `
			public class Many {
				public static void main(String[] a) throws Exception {
					Thread[] threads = new Thread[50];
					for (int t = 0; t < threads.length; t++) {
						final int id = t;
						threads[t] = new Thread(() -> { for (int i = 0; i < 200; i++) System.out.println("thread-" + id + "-line-" + i); });
						threads[t].start();
					}
					for (Thread thread : threads) thread.join();
				}
			}`;
		const { run, log } = begin('java', code);
		await run.result;
		const printed = lines(log, 'stdout');
		expect(printed).toHaveLength(50 * 200);
		expect(printed.every((text) => /^thread-\d+-line-\d+$/.test(text))).toBe(true);
	});

	it('stops a deadlocked program', async () => {
		const code = `
			public class Dead {
				static final Object A = new Object(), B = new Object();
				public static void main(String[] x) throws Exception {
					Thread t = new Thread(() -> { synchronized (A) { sleep(); synchronized (B) { } } });
					Thread u = new Thread(() -> { synchronized (B) { sleep(); synchronized (A) { } } });
					t.start(); u.start(); t.join();
				}
				static void sleep() { try { Thread.sleep(200); } catch (Exception e) { } }
			}`;
		const { run } = begin('java', code);
		await new Promise((resolve) => setTimeout(resolve, 2500));
		await run.stop();
		expect((await run.result).kind).toBe('stopped');
	});

	it('stops an endless loop', async () => {
		const { run } = begin(
			'java',
			'public class Loop { public static void main(String[] a) { while (true) { } } }',
		);
		await new Promise((resolve) => setTimeout(resolve, 2500));
		await run.stop();
		expect((await run.result).kind).toBe('stopped');
	});
});

describe('Python', () => {
	it('shows print output at once because Python is unbuffered', async () => {
		const { run, log } = begin('python', 'import time\nprint("a")\ntime.sleep(1)\nprint("b")');
		await new Promise((resolve) => setTimeout(resolve, 600));
		expect(lines(log, 'stdout')).toEqual(['a']);
		await run.result;
		expect(lines(log, 'stdout')).toEqual(['a', 'b']);
	});

	it('answers input()', async () => {
		const { run, log } = begin('python', 'print("hi " + input("name? "))');
		while (!log.endsWithPartialLine()) await new Promise((resolve) => setTimeout(resolve, 50));
		run.writeInput('Mo\n');
		await run.result;
		expect(lines(log, 'stdout')).toEqual(['name? hi Mo']);
	});
});

describe('Go', () => {
	it('runs a single file', async () => {
		const { run, log } = begin(
			'go',
			'package main\n\nimport "fmt"\n\nfunc main() { fmt.Println("go ok") }\n',
		);
		expect(await run.result).toMatchObject({ kind: 'exited', exitCode: 0 });
		expect(lines(log, 'stdout')).toEqual(['go ok']);
	});

	it('reports a compile error', async () => {
		const { run, log } = begin('go', 'package main\n\nfunc main() { var x int = "a" }\n');
		const result = await run.result;
		expect(result).toMatchObject({ kind: 'exited', exitCode: 1 });
		expect(lines(log, 'stderr').join('\n')).toContain('cannot use');
	});
});

describe('Failures and limits', () => {
	it('reports a missing command by name without starting anything', async () => {
		const entry = { key: 'nope', command: 'tinker-no-such-tool {file}', extension: 'txt' };
		const run = startRun(
			{ entry, code: 'x', workingDirectory: tempRoot, tempRoot },
			{ onOutput: () => undefined },
		);
		expect(await run.result).toMatchObject({
			kind: 'failed-to-start',
			reason: 'command-not-found',
			program: 'tinker-no-such-tool',
		});
	});

	it('keeps only the newest lines of very large output and stays responsive', async () => {
		const entry = findLanguage(defaultLanguages(process.platform), 'python');
		if (!entry) throw new Error('no python');
		const log = new OutputLog(1000);
		const run = startRun(
			{
				entry,
				code: 'for i in range(300000):\n    print("line", i)',
				workingDirectory: tempRoot,
				tempRoot,
			},
			{ onOutput: (stream, text) => log.write(stream, text) },
		);
		expect(await run.result).toMatchObject({ kind: 'exited', exitCode: 0 });
		const kept = log.lines();
		expect(kept.length).toBeLessThanOrEqual(1001);
		expect(kept.at(-1)?.text).toBe('line 299999');
	});
});
