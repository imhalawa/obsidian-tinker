import { spawn } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { killTree } from '../../../src/features/runner';
import { isAlive } from '../../support/is-alive';

function sleeper() {
	return spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
		stdio: 'ignore',
		detached: process.platform !== 'win32',
	});
}

describe('killTree', () => {
	it('kills the process and its group', async () => {
		const child = sleeper();
		await killTree(child, 'linux');
		await new Promise((resolve) => child.once('exit', resolve));
		expect(isAlive(child.pid ?? 0)).toBe(false);
	});

	it('does nothing for a process that never started', async () => {
		const child = spawn('tinker-no-such-command', [], { stdio: 'ignore' });
		child.once('error', () => undefined);
		await expect(killTree(child, 'linux')).resolves.toBeUndefined();
	});

	it('does not fail when the group is already gone', async () => {
		const child = sleeper();
		await killTree(child, 'linux');
		await new Promise((resolve) => child.once('exit', resolve));
		await expect(killTree(child, 'linux')).resolves.toBeUndefined();
	});

	it('asks taskkill on Windows and does not fail when it is missing', async () => {
		const child = sleeper();
		await expect(killTree(child, 'win32')).resolves.toBeUndefined();
		child.kill('SIGKILL');
	});
});
