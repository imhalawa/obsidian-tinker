import { ChildProcess, type SpawnOptions } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startJavaHelper } from '../../../src/features/java-help';

function fakeChild() {
	const stdin = new PassThrough();
	const stdout = new PassThrough();
	const stderr = new PassThrough();
	return Object.assign(new ChildProcess(), { pid: 4242, stdin, stdout, stderr });
}

let tempRoot = '';
beforeEach(() => {
	tempRoot = mkdtempSync(join(tmpdir(), 'tinker-start-helper-test-'));
});
afterEach(() => {
	rmSync(tempRoot, { recursive: true, force: true });
});

function setup() {
	const child = fakeChild();
	const calls: { program: string; args: readonly string[]; options: SpawnOptions }[] = [];
	const killed: ChildProcess[] = [];
	const written: string[] = [];
	child.stdin.on('data', (chunk: Buffer) => written.push(chunk.toString('utf8')));
	const spawn = (program: string, args: readonly string[], options: SpawnOptions) => {
		calls.push({ program, args, options });
		return child;
	};
	const kill = (target: ChildProcess) => {
		killed.push(target);
		// A real kill ends the process, which then reports its exit.
		queueMicrotask(() => child.emit('exit', null, 'SIGKILL'));
		return Promise.resolve(true);
	};
	const start = (
		sources: Record<string, string> = { 'TinkerJava.java': 'class TinkerJava {}' },
	) => startJavaHelper({ java: '/jdk/bin/java', sources, tempRoot, spawn, kill });
	return { child, calls, killed, written, start };
}

const folders = () => readdirSync(tempRoot);
const until = async (condition: () => boolean) => {
	for (let attempt = 0; attempt < 200 && !condition(); attempt++) {
		await new Promise((resolve) => setTimeout(resolve, 5));
	}
	expect(condition()).toBe(true);
};

describe('startJavaHelper', () => {
	it('writes the source files into one fresh folder under the temp root', async () => {
		const { start } = setup();
		await start({ 'TinkerJava.java': 'main text', 'Other.java': 'other text' });
		const [folder] = folders();
		expect(folders()).toHaveLength(1);
		expect(readFileSync(join(tempRoot, folder ?? '', 'TinkerJava.java'), 'utf8')).toBe(
			'main text',
		);
		expect(readFileSync(join(tempRoot, folder ?? '', 'Other.java'), 'utf8')).toBe('other text');
	});

	it('starts the given java with fixed arguments, no shell and a hidden window', async () => {
		const { start, calls } = setup();
		await start();
		const folder = join(tempRoot, folders()[0] ?? '');
		expect(calls).toHaveLength(1);
		expect(calls[0]?.program).toBe('/jdk/bin/java');
		expect(calls[0]?.args).toEqual([
			'-XX:+UseSerialGC',
			'-XX:TieredStopAtLevel=1',
			'-Xmx128m',
			'-Xlog:disable',
			'-Xlog:all=error:stderr',
			join(folder, 'TinkerJava.java'),
		]);
		expect(calls[0]?.options).toMatchObject({
			cwd: folder,
			stdio: ['pipe', 'pipe', 'pipe'],
			windowsHide: true,
		});
		expect(calls[0]?.options.shell).toBeUndefined();
		expect(calls[0]?.options.env).toBeUndefined();
	});

	it('frames outgoing messages with the byte length', async () => {
		const { start, written } = setup();
		const transport = await start();
		transport.send('{"a":"é"}');
		await until(() => written.length > 0);
		expect(written.join('')).toBe('Content-Length: 10\r\n\r\n{"a":"é"}');
	});

	it('hands incoming framed messages to the handler', async () => {
		const { start, child } = setup();
		const transport = await start();
		const received: string[] = [];
		transport.onMessage((message) => received.push(message));
		child.stdout.write('Content-Length: 2\r\n\r\n{}');
		await until(() => received.length > 0);
		expect(received).toEqual(['{}']);
	});

	it('kills the process tree and deletes the folder on close', async () => {
		const { start, killed, child } = setup();
		const transport = await start();
		transport.close();
		await until(() => folders().length === 0);
		expect(killed).toEqual([child]);
	});

	it('is safe to close twice', async () => {
		const { start, killed } = setup();
		const transport = await start();
		transport.close();
		transport.close();
		await until(() => folders().length === 0);
		expect(killed).toHaveLength(1);
	});

	it('reports the close to the handler once', async () => {
		const { start } = setup();
		const transport = await start();
		let closes = 0;
		transport.onClose(() => (closes += 1));
		transport.close();
		transport.close();
		expect(closes).toBe(1);
	});

	it('closes the transport and deletes the folder when the process crashes', async () => {
		const { start, child } = setup();
		const transport = await start();
		let closes = 0;
		transport.onClose(() => (closes += 1));
		child.emit('exit', 1, null);
		await until(() => folders().length === 0);
		expect(closes).toBe(1);
	});

	it('closes and deletes the folder when the program cannot start', async () => {
		const { start, child } = setup();
		const transport = await start();
		let closes = 0;
		transport.onClose(() => (closes += 1));
		Object.assign(child, { pid: undefined });
		child.emit('error', new Error('spawn java ENOENT'));
		await until(() => folders().length === 0);
		expect(closes).toBe(1);
	});

	it('keeps only the end of what the process writes to stderr', async () => {
		const { start, child } = setup();
		const transport = await start();
		child.stderr.write('x'.repeat(10_000));
		child.stderr.write('the end');
		await until(() => transport.diagnostic().endsWith('the end'));
		expect(transport.diagnostic().length).toBeLessThanOrEqual(4096);
	});

	it('deletes the folder and rejects when spawn throws', async () => {
		const failing = () => {
			throw new Error('spawn exploded');
		};
		await expect(
			startJavaHelper({
				java: 'java',
				sources: { 'TinkerJava.java': 'x' },
				tempRoot,
				spawn: failing,
			}),
		).rejects.toThrow('spawn exploded');
		expect(folders()).toHaveLength(0);
	});

	it.each(['../Escape.java', 'sub/File.java', 'a\\b.java', 'Notes.txt', ''])(
		'refuses the file name "%s"',
		async (name) => {
			const { start } = setup();
			await expect(start({ 'TinkerJava.java': 'x', [name]: 'y' })).rejects.toThrow(
				/file name/,
			);
			expect(folders()).toHaveLength(0);
			expect(existsSync(join(tempRoot, '..', 'Escape.java'))).toBe(false);
		},
	);

	it('refuses sources without the main file', async () => {
		const { start } = setup();
		await expect(start({ 'Other.java': 'y' })).rejects.toThrow(/TinkerJava\.java/);
		expect(folders()).toHaveLength(0);
	});
});
