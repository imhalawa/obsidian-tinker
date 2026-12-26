import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createSessionManager } from '../../../src/features/session';
import { stopSessionsOnUnload } from '../../../src/features/sessions';
import { FakeScheduler } from '../../support/fake-scheduler';
import { isAlive } from '../../support/is-alive';
import { pythonCommand } from '../../support/python-driver';

describe('stopSessionsOnUnload', () => {
	it('asks the registry and the manager to end everything before it returns', () => {
		const calls: string[] = [];
		stopSessionsOnUnload(
			{ disposeAll: () => (calls.push('registry'), Promise.resolve()) },
			{ stopAll: () => (calls.push('manager'), Promise.resolve()) },
		);
		expect(calls).toEqual(['registry', 'manager']);
	});

	it('still ends the sessions when the registry never loaded', () => {
		const calls: string[] = [];
		stopSessionsOnUnload(null, {
			stopAll: () => (calls.push('manager'), Promise.resolve()),
		});
		expect(calls).toEqual(['manager']);
	});

	it('does nothing when nothing loaded', () => {
		expect(() => stopSessionsOnUnload(null, null)).not.toThrow();
	});

	it('does not throw when the manager fails to stop', async () => {
		expect(() =>
			stopSessionsOnUnload(null, { stopAll: () => Promise.reject(new Error('boom')) }),
		).not.toThrow();
		await new Promise((resolve) => setTimeout(resolve, 0));
	});
});

describe('stopSessionsOnUnload with a live session', () => {
	let tempRoot = '';
	beforeAll(async () => {
		tempRoot = await mkdtemp(join(tmpdir(), 'tinker-unload-test-'));
	});
	afterAll(async () => {
		await rm(tempRoot, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
	});

	it('ends an idle session that no block uses', async () => {
		const manager = createSessionManager({
			languages: () => [
				{ key: 'python', command: `${pythonCommand()} {file}`, extension: 'py' },
			],
			workingDirectory: () => tempRoot,
			scheduler: new FakeScheduler(),
			tempRoot,
		});
		const managed = await manager.sessionFor('a.md', 'python');
		const pid = managed.session.pid ?? 0;
		stopSessionsOnUnload(null, manager);
		await managed.session.ended;
		expect(managed.session.state).toBe('ended');
		expect(isAlive(pid)).toBe(false);
		expect(manager.sessions()).toEqual([]);
	});
});
