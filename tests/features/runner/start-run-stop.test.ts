import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LanguageEntry } from '../../../src/features/language-map';
import * as killTreeModule from '../../../src/features/runner/kill-tree';
import { startRun } from '../../../src/features/runner';

vi.mock('../../../src/features/runner/kill-tree', async (importOriginal) => {
	const actual = await importOriginal<typeof killTreeModule>();
	return { ...actual, killTree: vi.fn(actual.killTree) };
});

const node: LanguageEntry = { key: 'js', command: `"${process.execPath}" {file}`, extension: 'js' };
const actualKillTree = await vi.importActual<typeof killTreeModule>(
	'../../../src/features/runner/kill-tree',
);
const realKill = actualKillTree.killTree;
const killTree = vi.mocked(killTreeModule.killTree);

let tempRoot = '';
beforeAll(async () => {
	tempRoot = await mkdtemp(join(tmpdir(), 'tinker-stop-test-'));
});
afterAll(async () => {
	await rm(tempRoot, { recursive: true, force: true });
});
beforeEach(() => {
	killTree.mockReset();
});

function begin(platform?: NodeJS.Platform, code = 'setInterval(() => {}, 1000)') {
	return startRun(
		{ entry: node, code, workingDirectory: tempRoot, tempRoot },
		{ onOutput: () => undefined },
		platform,
	);
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('startRun stop', () => {
	it('starts one kill for overlapping Stop calls and reports the run as stopped', async () => {
		killTree.mockImplementationOnce(async (child) => {
			await realKill(child);
			return true;
		});
		killTree.mockImplementation(() => Promise.resolve(false));
		const run = begin();
		await pause(300);
		await Promise.all([run.stop(), run.stop()]);
		expect(killTree).toHaveBeenCalledTimes(1);
		expect((await run.result).kind).toBe('stopped');
	});

	it('lets a later Stop start a new kill after a failed one', async () => {
		killTree.mockImplementationOnce(() => Promise.resolve(false));
		killTree.mockImplementationOnce(async (child) => {
			await realKill(child);
			return true;
		});
		const run = begin();
		await pause(300);
		await run.stop();
		expect(killTree).toHaveBeenCalledTimes(1);
		await run.stop();
		expect(killTree).toHaveBeenCalledTimes(2);
		expect((await run.result).kind).toBe('stopped');
	});

	it('settles the result when the kill fails', async () => {
		killTree.mockImplementation(async (child) => {
			await realKill(child);
			throw new Error('kill failed');
		});
		const run = begin();
		await pause(300);
		await run.stop();
		const result = await Promise.race([run.result, pause(5000).then(() => 'hung' as const)]);
		expect(result).not.toBe('hung');
	});

	describe('stop classification by platform', () => {
		// Exits with code 3 when it gets SIGUSR1, so a test can end it without SIGKILL.
		const exitOnSignal =
			"process.on('SIGUSR1', () => process.exit(3)); setInterval(() => {}, 1000)";

		it('reports stopped on win32 when the kill happened and the exit was not SIGKILL', async () => {
			killTree.mockImplementation((child) => {
				child.kill('SIGTERM');
				return Promise.resolve(true);
			});
			const run = begin('win32');
			await pause(300);
			await run.stop();
			expect((await run.result).kind).toBe('stopped');
			expect(killTree).toHaveBeenCalledWith(expect.anything(), 'win32');
		});

		it('keeps the real exit code on win32 when nothing was killed', async () => {
			killTree.mockImplementation((child) => {
				child.kill('SIGUSR1');
				return Promise.resolve(false);
			});
			const run = begin('win32', exitOnSignal);
			await pause(300);
			await run.stop();
			const result = await run.result;
			expect(result).toMatchObject({ kind: 'exited', exitCode: 3 });
		});

		it('keeps the real exit code on linux when the kill was not SIGKILL', async () => {
			killTree.mockImplementation((child) => {
				child.kill('SIGUSR1');
				return Promise.resolve(true);
			});
			const run = begin('linux', exitOnSignal);
			await pause(300);
			await run.stop();
			expect(await run.result).toMatchObject({ kind: 'exited', exitCode: 3 });
		});

		it('reports stopped on linux when the program dies from SIGKILL', async () => {
			killTree.mockImplementation((child) => {
				child.kill('SIGKILL');
				return Promise.resolve(true);
			});
			const run = begin('linux');
			await pause(300);
			await run.stop();
			expect((await run.result).kind).toBe('stopped');
		});
	});
});
