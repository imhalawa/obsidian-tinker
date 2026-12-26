import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { LanguageEntry } from '../../../src/features/language-map';
import { isAlive } from '../../support/is-alive';
import { startRun, type RunResult } from '../../../src/features/runner';

const node: LanguageEntry = { key: 'js', command: `"${process.execPath}" {file}`, extension: 'js' };

let tempRoot = '';
beforeAll(async () => {
	tempRoot = await mkdtemp(join(tmpdir(), 'tinker-test-'));
});
afterAll(async () => {
	await rm(tempRoot, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

function begin(
	code: string,
	entry: LanguageEntry = node,
	extra: { env?: Record<string, string> } = {},
) {
	const output: { stream: string; text: string; at: number }[] = [];
	const started = Date.now();
	const run = startRun(
		{ entry: { ...entry, ...extra }, code, workingDirectory: tempRoot, tempRoot },
		{ onOutput: (stream, text) => output.push({ stream, text, at: Date.now() - started }) },
	);
	const text = (stream: string) =>
		output
			.filter((piece) => piece.stream === stream)
			.map((piece) => piece.text)
			.join('');
	return { run, output, text };
}

function exited(result: RunResult) {
	if (result.kind !== 'exited') throw new Error(`expected exited, got ${result.kind}`);
	return result;
}

describe('startRun', () => {
	it('runs the code and reports its output and exit code', async () => {
		const { run, text } = begin('console.log("hello")');
		const result = exited(await run.result);
		expect(text('stdout')).toBe('hello\n');
		expect(result.exitCode).toBe(0);
	});

	it('keeps error output apart and reports a failing exit code', async () => {
		const { run, text } = begin('console.error("bad"); process.exit(3)');
		const result = exited(await run.result);
		expect(text('stderr')).toBe('bad\n');
		expect(text('stdout')).toBe('');
		expect(result.exitCode).toBe(3);
	});

	it('reports how long the run took', async () => {
		const { run } = begin('setTimeout(() => {}, 200)');
		expect(exited(await run.result).durationMs).toBeGreaterThanOrEqual(150);
	});

	it('streams output while the program is still running', async () => {
		const { run, output } = begin(
			'console.log("first"); setTimeout(() => console.log("second"), 600)',
		);
		const result = exited(await run.result);
		const first = output.find((piece) => piece.text.includes('first'));
		expect(first?.at).toBeLessThan(result.durationMs - 300);
	});

	it('shows a prompt that has no newline at once', async () => {
		const { run, output } = begin('process.stdout.write("name? "); setTimeout(() => {}, 600)');
		await run.result;
		expect(output[0]?.text).toBe('name? ');
		expect(output[0]?.at).toBeLessThan(500);
	});

	it('passes typed input to the program', async () => {
		const { run, text } = begin(
			'process.stdin.once("data", (d) => { console.log("got " + d.toString().trim()); process.exit(0); })',
		);
		run.writeInput('Mo\n');
		await run.result;
		expect(text('stdout')).toBe('got Mo\n');
	});

	it('ends the input when asked, so a program reading to the end finishes', async () => {
		const { run, text } = begin(
			'let n = 0; process.stdin.on("data", (d) => (n += d.length)); process.stdin.on("end", () => console.log("bytes " + n))',
		);
		run.writeInput('abc');
		run.closeInput();
		await run.result;
		expect(text('stdout')).toBe('bytes 3\n');
	});

	it('ignores input sent after the program ended', async () => {
		const { run } = begin('1');
		await run.result;
		expect(() => run.writeInput('late\n')).not.toThrow();
		expect(() => run.closeInput()).not.toThrow();
	});

	it('reports a missing command with its name', async () => {
		const { run } = begin('x', {
			key: 'x',
			command: 'tinker-no-such-command {file}',
			extension: 'x',
		});
		expect(await run.result).toEqual({
			kind: 'failed-to-start',
			reason: 'command-not-found',
			program: 'tinker-no-such-command',
			message:
				'The command "tinker-no-such-command" was not found. Change it in Settings, Tinker.',
		});
	});

	it('reports an empty command', async () => {
		const { run } = begin('x', { key: 'x', command: '  ', extension: 'x' });
		expect(await run.result).toMatchObject({
			kind: 'failed-to-start',
			reason: 'invalid-command',
		});
	});

	it('reports a command that cannot be run, with the reason', async () => {
		const { run } = begin('x', { key: 'x', command: `"${tempRoot}" {file}`, extension: 'x' });
		// Windows does not treat a folder as a program at all, so it is reported as not found.
		const reason = process.platform === 'win32' ? 'command-not-found' : 'other';
		expect(await run.result).toMatchObject({ kind: 'failed-to-start', reason });
	});

	it('reports a missing working directory as such, not as a missing command', async () => {
		const run = startRun(
			{ entry: node, code: '1', workingDirectory: join(tempRoot, 'gone'), tempRoot },
			{ onOutput: () => undefined },
		);
		expect(await run.result).toMatchObject({
			kind: 'failed-to-start',
			reason: 'working-directory-missing',
		});
	});

	it('reports a temporary folder that cannot be made instead of throwing', async () => {
		const blocker = join(tempRoot, 'a-file');
		await writeFile(blocker, 'x');
		const run = startRun(
			{
				entry: node,
				code: '1',
				workingDirectory: tempRoot,
				tempRoot: join(blocker, 'inside'),
			},
			{ onOutput: () => undefined },
		);
		expect(await run.result).toMatchObject({ kind: 'failed-to-start', reason: 'other' });
	});

	it('keeps the real exit code when Stop comes just after the program exited', async () => {
		// The program prints its id and exits. A sleeper it leaves behind holds the output pipe open,
		// so the result is not final yet. The sleeper is in its own process group, so the cleanup after
		// the exit cannot kill it. The test stops the run only once the program's process is gone.
		const { run, text } = begin(`
			const { spawn } = require('node:child_process');
			spawn(process.execPath, ['-e', 'setTimeout(() => {}, 1500)'], {
				stdio: 'inherit',
				detached: process.platform !== 'win32',
			}).unref();
			console.log('pid ' + process.pid);
			process.exit(5);
		`);
		const parent = await vi.waitFor(
			() => {
				const found = /pid (\d+)/.exec(text('stdout'));
				if (!found) throw new Error('The program has not printed its id yet.');
				return Number(found[1]);
			},
			{ timeout: 10000 },
		);
		await vi.waitFor(() => expect(isAlive(parent)).toBe(false), { timeout: 10000 });
		await run.stop();
		expect(exited(await run.result).exitCode).toBe(5);
	});

	it('accepts input, end of input and stop on a run that never started', async () => {
		const { run } = begin('x', { key: 'x', command: '  ', extension: 'x' });
		await run.result;
		run.writeInput('a');
		run.closeInput();
		await expect(run.stop()).resolves.toBeUndefined();
	});

	it('stops an endless loop', async () => {
		const { run } = begin('while (true) {}');
		await new Promise((resolve) => setTimeout(resolve, 300));
		const before = Date.now();
		await run.stop();
		const result = await run.result;
		expect(result.kind).toBe('stopped');
		expect(Date.now() - before).toBeLessThan(3000);
	});

	it('stops every process the program started', async () => {
		const code = `
			const { spawn } = require("node:child_process");
			const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
			console.log(child.pid);
			setInterval(() => {}, 1000);
		`;
		const { run, text } = begin(code);
		while (!text('stdout').includes('\n'))
			await new Promise((resolve) => setTimeout(resolve, 50));
		const grandchild = Number(text('stdout').trim());
		await run.stop();
		await run.result;
		await new Promise((resolve) => setTimeout(resolve, 300));
		expect(isAlive(grandchild)).toBe(false);
	});

	it('cleans up a child that outlives its parent', async () => {
		const code = `
			const { spawn } = require("node:child_process");
			const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
			child.unref();
			console.log(child.pid);
		`;
		const { run, text } = begin(code);
		const result = exited(await run.result);
		expect(result.exitCode).toBe(0);
		await new Promise((resolve) => setTimeout(resolve, 300));
		expect(isAlive(Number(text('stdout').trim()))).toBe(false);
	});

	it('does nothing when stop comes after the end', async () => {
		const { run } = begin('1');
		const result = await run.result;
		await run.stop();
		expect(result.kind).toBe('exited');
	});

	it('removes its temporary folder', async () => {
		const { run } = begin('1');
		const folder = run.workDirectory;
		expect(existsSync(folder)).toBe(true);
		await run.result;
		await vi.waitFor(() => expect(existsSync(folder)).toBe(false));
	});

	it('runs in the working directory it was given', async () => {
		const { run, text } = begin('console.log(process.cwd())');
		await run.result;
		expect(text('stdout').trim()).toBe(tempRoot);
	});

	it('applies the environment of the language entry', async () => {
		const { run, text } = begin('console.log(process.env.TINKER_TEST)', node, {
			env: { TINKER_TEST: 'yes' },
		});
		await run.result;
		expect(text('stdout')).toBe('yes\n');
	});

	it('decodes a character that arrives in two pieces', async () => {
		const code = `
			const bytes = Buffer.from("é€");
			process.stdout.write(bytes.subarray(0, 3));
			setTimeout(() => process.stdout.write(bytes.subarray(3)), 150);
		`;
		const { run, text } = begin(code);
		await run.result;
		expect(text('stdout')).toBe('é€');
	});

	it('handles very large output', async () => {
		const { run, output } = begin(
			'for (let i = 0; i < 200000; i++) process.stdout.write("line " + i + "\\n")',
		);
		const result = exited(await run.result);
		const all = output.map((piece) => piece.text).join('');
		expect(result.exitCode).toBe(0);
		expect(all.split('\n')).toHaveLength(200001);
		expect(all.endsWith('line 199999\n')).toBe(true);
	});

	it('runs several programs at the same time without mixing them', async () => {
		const first = begin('setTimeout(() => console.log("one"), 200)');
		const second = begin('setTimeout(() => console.log("two"), 100)');
		await Promise.all([first.run.result, second.run.result]);
		expect(first.text('stdout')).toBe('one\n');
		expect(second.text('stdout')).toBe('two\n');
	});

	it('refuses a file extension that could leave the run folder', async () => {
		const outside = join(tempRoot, 'outside-target');
		const { run } = begin('x', { ...node, extension: 'x/../../outside-target' });
		expect(await run.result).toMatchObject({
			kind: 'failed-to-start',
			reason: 'invalid-command',
		});
		expect(existsSync(outside)).toBe(false);
	});

	it('works with a temp folder given as a relative path', async () => {
		const run = startRun(
			{
				entry: node,
				code: 'console.log("relative")',
				workingDirectory: tmpdir(),
				tempRoot: relative(process.cwd(), tempRoot),
			},
			{ onOutput: () => undefined },
		);
		expect(exited(await run.result).exitCode).toBe(0);
	});
	describe('a Java file with a package line', () => {
		const echoPath: LanguageEntry = {
			key: 'java',
			command: `"${process.execPath}" -e "console.log(process.argv[1])" {file}`,
			extension: 'java',
		};
		const pathOf = async (code: string, entry: LanguageEntry = echoPath) => {
			const { run, text } = begin(code, entry);
			await run.result;
			return text('stdout').trim().replaceAll('\\', '/');
		};

		it('sits in folders named like the package, because Java 22 and newer check that', async () => {
			expect(await pathOf('package com.example;\nclass A {}')).toMatch(
				/\/com\/example\/block\.java$/,
			);
		});

		it('stays in the run folder when the package folders cannot be made', async () => {
			const tooLong = 'a'.repeat(300);
			expect(await pathOf(`package ${tooLong};\nclass A {}`)).toMatch(
				/\/tinker-[^/]+\/block\.java$/,
			);
		});

		it('stays in the run folder without a package line', async () => {
			expect(await pathOf('class A {}')).toMatch(/\/tinker-[^/]+\/block\.java$/);
		});

		it('does not touch other languages', async () => {
			const other: LanguageEntry = { ...echoPath, key: 'go', extension: 'go' };
			expect(await pathOf('package main', other)).toMatch(/\/tinker-[^/]+\/block\.go$/);
		});
	});
});
