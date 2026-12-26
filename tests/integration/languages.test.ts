import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { existsSync } from 'node:fs';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { defaultLanguages, findLanguage, findOnPath } from '../../src/features/language-map';
import { OutputLog } from '../../src/features/output-log';
import { startRun, type RunHandle } from '../../src/features/runner';

/**
 * These tests need a JDK (25 for compact files), Python (3.10 or newer) and Go (1.24 or newer) on the PATH. CI installs them.
 * On a machine without a toolchain the tests of that language do not run. In CI they always run,
 * so a missing toolchain fails the build.
 */
const available = (program: string) =>
	process.env['CI'] !== undefined ||
	findOnPath(program, {
		pathVariable: process.env['PATH'] ?? '',
		platform: process.platform,
		isFile: existsSync,
	}) !== null;
const hasJava = available('java');
const hasPython = available('python3') || available('python');
const hasGo = available('go');

let tempRoot = '';
const started: RunHandle[] = [];
afterEach(async () => {
	await Promise.all(started.splice(0).map((run) => run.stop().catch(() => undefined)));
});
beforeAll(async () => {
	tempRoot = await mkdtemp(join(tmpdir(), 'tinker-lang-'));
});
afterAll(async () => {
	await rm(tempRoot, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

function begin(language: string, code: string) {
	const entry = findLanguage(defaultLanguages(process.platform), language);
	if (!entry) throw new Error(`no default language ${language}`);
	const log = new OutputLog(100000);
	const run = startRun(
		{ entry, code, workingDirectory: tempRoot, tempRoot },
		{ onOutput: (stream, text) => log.write(stream, text) },
	);
	started.push(run);
	return { run, log };
}

/** Waits until the condition holds, or fails when it does not within the time. */
async function until(condition: () => boolean, milliseconds = 15000): Promise<void> {
	const deadline = Date.now() + milliseconds;
	while (!condition()) {
		if (Date.now() > deadline) throw new Error('timed out waiting for the program');
		await new Promise((resolve) => setTimeout(resolve, 25));
	}
}

const lines = (log: OutputLog, stream: string) =>
	log
		.lines()
		.filter((line) => line.stream === stream)
		.map((line) => line.text)
		.filter((text) => !text.startsWith('Picked up JAVA_TOOL_OPTIONS'));

describe.skipIf(!hasJava)('Java', () => {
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

	it('runs a class that has a package line', async () => {
		const code =
			'package demo.app;\npublic class Packaged { public static void main(String[] a) { System.out.println("packaged"); } }';
		const { run, log } = begin('java', code);
		expect(await run.result).toMatchObject({ kind: 'exited', exitCode: 0 });
		expect(lines(log, 'stdout')).toEqual(['packaged']);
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
		await until(() => log.endsWithPartialLine());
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
					t.start(); u.start(); System.out.println("ready"); t.join();
				}
				static void sleep() { try { Thread.sleep(200); } catch (Exception e) { } }
			}`;
		const { run, log } = begin('java', code);
		await until(() => lines(log, 'stdout').includes('ready'));
		await new Promise((resolve) => setTimeout(resolve, 1000));
		await run.stop();
		expect((await run.result).kind).toBe('stopped');
	});

	it('stops an endless loop', async () => {
		const { run, log } = begin(
			'java',
			'public class Loop { public static void main(String[] a) { System.out.println("ready"); while (true) { } } }',
		);
		await until(() => lines(log, 'stdout').includes('ready'));
		await new Promise((resolve) => setTimeout(resolve, 1000));
		await run.stop();
		expect((await run.result).kind).toBe('stopped');
	});
});

describe.skipIf(!hasPython)('Python', () => {
	it('shows print output at once because Python is unbuffered', async () => {
		const { run, log } = begin('python', 'import time\nprint("a")\ntime.sleep(3)\nprint("b")');
		await until(() => lines(log, 'stdout').length > 0);
		expect(lines(log, 'stdout')).toEqual(['a']);
		await run.result;
		expect(lines(log, 'stdout')).toEqual(['a', 'b']);
	});

	it('answers input()', async () => {
		const { run, log } = begin('python', 'print("hi " + input("name? "))');
		await until(() => log.endsWithPartialLine());
		run.writeInput('Mo\n');
		await run.result;
		expect(lines(log, 'stdout')).toEqual(['name? hi Mo']);
	});
});

// The first Go build of a run compiles the standard library, which is slow on a cold Windows runner.
describe.skipIf(!hasGo)('Go', { timeout: 120_000 }, () => {
	it('runs a single file', async () => {
		const { run, log } = begin(
			'go',
			'package main\n\nimport "fmt"\n\nfunc main() { fmt.Println("go ok") }\n',
		);
		expect(await run.result).toMatchObject({ kind: 'exited', exitCode: 0 });
		expect(lines(log, 'stdout')).toEqual(['go ok']);
	});

	it('answers a prompt that has no newline', async () => {
		const code =
			'package main\n\nimport (\n\t"bufio"\n\t"fmt"\n\t"os"\n)\n\nfunc main() {\n\tfmt.Print("name? ")\n\tline, _ := bufio.NewReader(os.Stdin).ReadString(\'\\n\')\n\tfmt.Print("hi ", line)\n}\n';
		const { run, log } = begin('go', code);
		await until(() => log.endsWithPartialLine(), 100_000);
		expect(lines(log, 'stdout')).toEqual(['name? ']);
		run.writeInput('Mo\n');
		await run.result;
		expect(lines(log, 'stdout').join('')).toBe('name? hi Mo');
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

	it('keeps only the newest lines of very large output', async () => {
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
		expect(log.droppedLines).toBeGreaterThan(290000);
		expect(kept.at(-1)?.text).toBe('line 299999');
	});
});
