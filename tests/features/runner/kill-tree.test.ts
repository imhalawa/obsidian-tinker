import { spawn, type ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { killTree } from '../../../src/features/runner';
import { isAlive } from '../../support/is-alive';

const sleepForever = 'setInterval(() => {}, 1000)';

function sleeper(detached = process.platform !== 'win32'): ChildProcess {
	return spawn(process.execPath, ['-e', sleepForever], { stdio: 'ignore', detached });
}

function exited(child: ChildProcess): Promise<void> {
	return new Promise((resolve) => child.once('exit', () => resolve()));
}

async function waitUntilDead(pid: number): Promise<boolean> {
	const deadline = Date.now() + 5000;
	while (Date.now() < deadline) {
		if (!isAlive(pid)) return true;
		await new Promise((resolve) => setTimeout(resolve, 20));
	}
	return false;
}

function parentWithGrandchild(): Promise<{ parent: ChildProcess; grandchildPid: number }> {
	const script = `
		const { spawn } = require('node:child_process');
		const grandchild = spawn(process.execPath, ['-e', ${JSON.stringify(sleepForever)}], { stdio: 'ignore' });
		console.log(grandchild.pid);
		${sleepForever};
	`;
	const parent = spawn(process.execPath, ['-e', script], {
		stdio: ['ignore', 'pipe', 'ignore'],
		detached: true,
	});
	return new Promise((resolve) => {
		parent.stdout?.once('data', (data: Buffer) =>
			resolve({ parent, grandchildPid: Number(data.toString().trim()) }),
		);
	});
}

describe.skipIf(process.platform === 'win32')('killTree on a process group', () => {
	it('kills the process and its grandchild', async () => {
		const { parent, grandchildPid } = await parentWithGrandchild();
		expect(isAlive(grandchildPid)).toBe(true);
		const gone = exited(parent);
		await killTree(parent, 'linux');
		await gone;
		expect(await waitUntilDead(grandchildPid)).toBe(true);
	});

	it('kills a child that does not lead its own group', async () => {
		const child = sleeper(false);
		const gone = exited(child);
		await killTree(child, 'linux');
		await gone;
		expect(isAlive(child.pid ?? 0)).toBe(false);
	});

	it('does not signal a process that already exited', async () => {
		const child = sleeper();
		const gone = exited(child);
		child.kill('SIGKILL');
		await gone;
		const signal = vi.spyOn(process, 'kill');
		await killTree(child, 'linux');
		expect(signal).not.toHaveBeenCalled();
		signal.mockRestore();
	});
});

describe('killTree', () => {
	it('does nothing for a process that never started', async () => {
		const child = spawn('tinker-no-such-command', [], { stdio: 'ignore' });
		child.once('error', () => undefined);
		await expect(killTree(child, 'linux')).resolves.toBe(false);
	});
});

describe('killTree on Windows', () => {
	function fakeKiller(exitCode: number | 'error') {
		const killer = new EventEmitter();
		const spawnKiller = vi.fn(() => {
			queueMicrotask(() =>
				exitCode === 'error'
					? killer.emit('error', new Error('missing'))
					: killer.emit('close', exitCode),
			);
			return killer;
		});
		return { spawnKiller: spawnKiller as unknown as typeof spawn, calls: spawnKiller };
	}

	it('asks taskkill to end the whole tree by process id', async () => {
		const child = sleeper();
		const { spawnKiller, calls } = fakeKiller(0);
		await killTree(child, 'win32', spawnKiller);
		expect(calls.mock.calls[0]?.slice(0, 2)).toEqual([
			'taskkill',
			['/pid', String(child.pid), '/T', '/F'],
		]);
		child.kill('SIGKILL');
	});

	it.each([
		['taskkill fails', 1],
		['taskkill is missing', 'error' as const],
	])('kills the child itself when %s', async (_name, outcome) => {
		const child = sleeper();
		const kill = vi.spyOn(child, 'kill');
		await killTree(child, 'win32', fakeKiller(outcome).spawnKiller);
		expect(kill).toHaveBeenCalled();
		child.kill('SIGKILL');
	});

	it('leaves the child alone when taskkill says the process is gone', async () => {
		const child = sleeper();
		const kill = vi.spyOn(child, 'kill');
		await expect(killTree(child, 'win32', fakeKiller(128).spawnKiller)).resolves.toBe(false);
		expect(kill).not.toHaveBeenCalled();
		child.kill('SIGKILL');
	});

	it('says whether the program was killed', async () => {
		const child = sleeper();
		await expect(killTree(child, 'win32', fakeKiller(0).spawnKiller)).resolves.toBe(true);
		child.kill('SIGKILL');
	});
});
