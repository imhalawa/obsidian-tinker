import { describe, expect, it } from 'vitest';
import { SavedOutputStore, hashCode } from '../../../src/features/saved-output';
import { SessionRegistry } from '../../../src/features/sessions';
import type { SessionRunTarget } from '../../../src/features/sessions';
import type { RunHandle, RunListeners, RunRequest, RunResult } from '../../../src/features/runner';
import { parseSettings } from '../../../src/features/settings';

interface Started {
	via: 'session' | 'standalone';
	target?: SessionRunTarget;
	request: RunRequest;
	listeners: RunListeners;
	finish: (result: RunResult) => void;
	calls: string[];
}

function setup() {
	const settings = parseSettings(null, 'linux');
	const store = new SavedOutputStore();
	const started: Started[] = [];
	const ended: string[] = [];
	const idleEnded: string[][] = [];
	const open = new Set<string>();
	const handle = (
		via: Started['via'],
		request: RunRequest,
		listeners: RunListeners,
		target?: SessionRunTarget,
	) => {
		let finish: (result: RunResult) => void = () => undefined;
		const result = new Promise<RunResult>((resolve) => (finish = resolve));
		const calls: string[] = [];
		started.push({ via, ...(target ? { target } : {}), request, listeners, finish, calls });
		const run: RunHandle = {
			workDirectory: '',
			result,
			writeInput: () => undefined,
			closeInput: () => undefined,
			stop: () => {
				calls.push('stop');
				finish({ kind: 'stopped', durationMs: 0, variablesLost: via === 'session' });
				return Promise.resolve();
			},
			...(via === 'session' ? { interrupt: () => void calls.push('interrupt') } : {}),
		};
		return run;
	};
	const registry = new SessionRegistry({
		getSettings: () => settings,
		tempRoot: '/tmp/t',
		workingDirectory: () => '/vault',
		store,
		persist: () => undefined,
		now: () => 1000,
		openPaths: () => open,
		scheduler: { now: () => 0, setTimer: () => 0, clearTimer: () => undefined },
		start: (request, listeners) => handle('standalone', request, listeners),
		shared: {
			accepts: (key, code) => key === 'java' && !code.startsWith('package'),
			start: (target, request, listeners) => handle('session', request, listeners, target),
			endSessionsInside: (path) => void ended.push(path),
			endIdleSessionsOutside: (open) => void idleEnded.push([...open]),
		},
	});
	return { registry, store, started, ended, idleEnded, open };
}

describe('SessionRegistry with shared runs', () => {
	it('runs a Java block in the session of its note', () => {
		const { registry, started } = setup();
		registry.run('a.md', 2, 'java', 'int x = 1;');
		expect(started).toHaveLength(1);
		expect(started[0]).toMatchObject({
			via: 'session',
			target: { note: 'a.md', blockId: 'block-2' },
		});
	});

	it.each([
		['a Python block', 'python', 'print(1)'],
		['a Go block', 'go', 'package main'],
		['a Java block with a package line', 'java', 'package demo;'],
	])('runs %s on its own', (_name, language, code) => {
		const { registry, started } = setup();
		registry.run('a.md', 0, language, code);
		expect(started.map((entry) => entry.via)).toEqual(['standalone']);
	});

	it('uses the new path of a note that was renamed', () => {
		const { registry, started } = setup();
		registry.sessionFor('a.md', 1, 'int x;');
		registry.rename('a.md', 'b.md');
		registry.run('b.md', 1, 'java', 'int x;');
		expect(started[0]?.target).toEqual({ note: 'b.md', blockId: 'block-1' });
	});

	it('does not run a block again while it waits for its turn', () => {
		const { registry, started } = setup();
		registry.run('a.md', 0, 'java', 'int x;');
		started[0]?.listeners.onWaitingForTurn?.(true);
		registry.run('a.md', 0, 'java', 'int x;');
		expect(started).toHaveLength(1);
		expect(registry.runningCount()).toBe(1);
	});

	it('does not clear a block that waits', () => {
		const { registry, started } = setup();
		registry.run('a.md', 0, 'java', 'int x;');
		started[0]?.listeners.onWaitingForTurn?.(true);
		registry.clear('a.md', 0);
		expect(registry.sessionFor('a.md', 0, 'int x;').state).toEqual({ kind: 'waiting' });
	});

	it('does not save a block that still waits for its turn when the plugin unloads', () => {
		const { registry, store, started } = setup();
		registry.run('a.md', 0, 'java', 'int x;');
		started[0]?.listeners.onWaitingForTurn?.(true);
		expect(registry.snapshotRunning()).toBe(false);
		expect(store.find('a.md', 0, hashCode('int x;'))).toBeNull();
	});

	it('saves a block that runs in a session when the plugin unloads', () => {
		const { registry, store, started } = setup();
		registry.run('a.md', 0, 'java', 'int x;');
		started[0]?.listeners.onOutput('stdout', 'hi\n');
		expect(registry.snapshotRunning()).toBe(true);
		expect(store.find('a.md', 0, hashCode('int x;'))).not.toBeNull();
	});

	it('ends the idle sessions of notes that are closed', () => {
		const { registry, idleEnded } = setup();
		registry.stopClosedNotes(new Set(['open.md']));
		expect(idleEnded).toEqual([['open.md']]);
	});

	it('leaves idle sessions alone when only the bars went away', () => {
		const { registry, idleEnded } = setup();
		registry.stopClosedNotes(new Set(['open.md']), false);
		expect(idleEnded).toEqual([]);
	});

	it('interrupts a running block of a session, and says whether it can', () => {
		const { registry, started } = setup();
		registry.run('a.md', 0, 'java', 'int x;');
		registry.run('a.md', 1, 'python', 'x');
		expect(registry.canInterrupt('a.md', 0)).toBe(true);
		expect(registry.canInterrupt('a.md', 1)).toBe(false);
		expect(registry.canInterrupt('a.md', 7)).toBe(false);
		registry.interrupt('a.md', 0);
		registry.interrupt('a.md', 1);
		registry.interrupt('a.md', 7);
		expect(started.map((entry) => entry.calls)).toEqual([['interrupt'], []]);
	});

	it('stops running and waiting blocks with stop all', () => {
		const { registry, started } = setup();
		registry.run('a.md', 0, 'java', 'int x;');
		registry.run('a.md', 1, 'java', 'int y;');
		started[1]?.listeners.onWaitingForTurn?.(true);
		registry.stopAll();
		expect(started.map((entry) => entry.calls)).toEqual([['stop'], ['stop']]);
	});

	it('stops running and waiting blocks when the plugin is unloaded', async () => {
		const { registry, started } = setup();
		registry.run('a.md', 0, 'java', 'int x;');
		registry.run('a.md', 1, 'java', 'int y;');
		started[1]?.listeners.onWaitingForTurn?.(true);
		await registry.disposeAll();
		expect(started.map((entry) => entry.calls)).toEqual([['stop'], ['stop']]);
	});

	it('stops the running blocks of a note that was closed', () => {
		const { registry, started } = setup();
		registry.run('a.md', 0, 'java', 'int x;');
		registry.stopClosedNotes(new Set());
		expect(started[0]?.calls).toEqual(['stop']);
	});

	it('ends the sessions under a path when a note is renamed or deleted', () => {
		const { registry, ended } = setup();
		registry.rename('a.md', 'b.md');
		registry.removeNote('c.md');
		expect(ended).toEqual(['a.md', 'c.md']);
	});

	it('keeps the output of a session run, like any other run', async () => {
		const { registry, started, store } = setup();
		registry.run('a.md', 3, 'java', 'int x = 1;');
		started[0]?.listeners.onOutput('stdout', '42\n');
		started[0]?.finish({
			kind: 'exited',
			exitCode: 0,
			signal: null,
			durationMs: 400,
			runNumber: 2,
		});
		await registry.sessionFor('a.md', 3, 'int x = 1;').settled();
		await Promise.resolve();
		expect(store.find('a.md', 3, hashCode('int x = 1;'))?.entry).toMatchObject({
			lines: [{ stream: 'stdout', text: '42' }],
			exitCode: 0,
			durationMs: 400,
		});
	});
});
