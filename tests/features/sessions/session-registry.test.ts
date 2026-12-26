import { describe, expect, it, vi } from 'vitest';
import { defaultLanguages } from '../../../src/features/language-map';
import { SavedOutputStore, hashCode } from '../../../src/features/saved-output';
import { SessionRegistry } from '../../../src/features/sessions';
import type { RunHandle, RunListeners, RunRequest, RunResult } from '../../../src/features/runner';
import { parseSettings } from '../../../src/features/settings';

function setup(options: { stuckBlocks?: string[] } = {}) {
	const settings = parseSettings(null, 'linux');
	const store = new SavedOutputStore();
	const started: {
		request: RunRequest;
		listeners: RunListeners;
		finish: (result: RunResult) => void;
	}[] = [];
	let persisted = 0;
	const clock = { now: 0 };
	let stops = 0;
	const open = new Set<string>();
	const timers: { task: () => void; delay: number }[] = [];
	const registry = new SessionRegistry({
		getSettings: () => settings,
		tempRoot: '/tmp/t',
		workingDirectory: () => '/vault',
		store,
		persist: () => void persisted++,
		now: () => 1000,
		openPaths: () => open,
		scheduler: {
			now: () => clock.now,
			setTimer: (task, delay) => (timers.push({ task, delay }), timers.length),
			clearTimer: () => undefined,
		},
		start: (request, listeners) => {
			let finish: (result: RunResult) => void = () => undefined;
			const result = new Promise<RunResult>((resolve) => (finish = resolve));
			started.push({ request, listeners, finish });
			const handle: RunHandle = {
				workDirectory: '/x',
				result,
				writeInput: () => undefined,
				closeInput: () => undefined,
				stop: () => {
					stops++;
					// A program that survives its kill: stop resolves and the run never ends.
					if (!options.stuckBlocks?.includes(request.code))
						finish({ kind: 'stopped', durationMs: 0 });
					return Promise.resolve();
				},
			};
			return handle;
		},
	});
	return {
		registry,
		store,
		started,
		settings,
		open,
		clock,
		timers,
		stops: () => stops,
		persisted: () => persisted,
	};
}

class CountingPromise extends Promise<void> {
	handlers = 0;

	override then<A = void, B = never>(
		onFulfilled?: ((value: void) => A | PromiseLike<A>) | null,
		onRejected?: ((reason: unknown) => B | PromiseLike<B>) | null,
	): Promise<A | B> {
		this.handlers++;
		return super.then(onFulfilled, onRejected);
	}
}

describe('SessionRegistry', () => {
	it('gives the same session for the same note and block', () => {
		const { registry } = setup();
		expect(registry.sessionFor('a.md', 0, 'x')).toBe(registry.sessionFor('a.md', 0, 'x'));
	});

	it('gives different sessions for different blocks and notes', () => {
		const { registry } = setup();
		const first = registry.sessionFor('a.md', 0, 'x');
		expect(registry.sessionFor('a.md', 1, 'x')).not.toBe(first);
		expect(registry.sessionFor('b.md', 0, 'x')).not.toBe(first);
	});

	it('shows saved output when a block is first seen', () => {
		const { registry, store } = setup();
		store.save('a.md', 0, {
			codeHash: hashCode('code'),
			exitCode: 0,
			durationMs: 4,
			savedAt: 1,
			lines: [{ stream: 'stdout', text: 'old' }],
		});
		const session = registry.sessionFor('a.md', 0, 'code');
		expect(session.state).toMatchObject({ kind: 'finished', durationMs: 4 });
		expect(session.log.lines()).toEqual([{ stream: 'stdout', text: 'old' }]);
		expect(registry.isOlderCode('a.md', 0, 'code')).toBe(false);
		expect(registry.isOlderCode('a.md', 0, 'changed')).toBe(true);
	});

	it('runs a block with the command of its language, and the code', () => {
		const { registry, started } = setup();
		const outcome = registry.run('a.md', 0, 'java', 'class A {}');
		expect(outcome).toEqual({ kind: 'started' });
		expect(started[0]?.request).toEqual({
			entry: defaultLanguages('linux')[0],
			code: 'class A {}',
			workingDirectory: '/vault',
			tempRoot: '/tmp/t',
		});
	});

	it('does not run a language that is not in the map', () => {
		const { registry, started } = setup();
		expect(registry.run('a.md', 0, 'cobol', 'x')).toEqual({
			kind: 'unknown-language',
			language: 'cobol',
		});
		expect(started).toHaveLength(0);
	});

	it('uses the language map in the settings, not anything in the code', () => {
		const { registry, started, settings } = setup();
		settings.languages = [{ key: 'java', command: 'safe {file}', extension: 'java' }];
		registry.run('a.md', 0, 'java', '// {cmd=rm -rf /}\nclass A {}');
		expect(started[0]?.request.entry.command).toBe('safe {file}');
	});

	it('saves the output and persists when a run ends', async () => {
		const { registry, started, store, persisted } = setup();
		registry.run('a.md', 2, 'java', 'code');
		started[0]?.listeners.onOutput('stdout', 'out\n');
		started[0]?.finish({ kind: 'exited', exitCode: 1, signal: null, durationMs: 9 });
		await registry.sessionFor('a.md', 2, 'code').settled();
		expect(store.find('a.md', 2, hashCode('code'))?.entry).toEqual({
			codeHash: hashCode('code'),
			exitCode: 1,
			durationMs: 9,
			savedAt: 1000,
			lines: [{ stream: 'stdout', text: 'out' }],
		});
		expect(persisted()).toBe(1);
	});

	it.each([
		[
			'a failed session run',
			{ kind: 'exited' as const, exitCode: null, signal: null, durationMs: 9 },
			'failed',
		],
		['an interrupted run', { kind: 'interrupted' as const, durationMs: 9 }, 'interrupted'],
	])('saves %s with its outcome', async (_name, result, outcome) => {
		const { registry, started, store } = setup();
		registry.run('a.md', 0, 'java', 'code');
		started[0]?.finish(result);
		await registry.sessionFor('a.md', 0, 'code').settled();
		expect(store.find('a.md', 0, hashCode('code'))?.entry).toMatchObject({
			exitCode: null,
			outcome,
		});
	});

	it('does not save a run that failed to start', async () => {
		const { registry, started, store } = setup();
		registry.run('a.md', 0, 'java', 'code');
		started[0]?.finish({
			kind: 'failed-to-start',
			reason: 'command-not-found',
			program: 'java',
			message: 'm',
		});
		await registry.sessionFor('a.md', 0, 'code').settled();
		expect(store.find('a.md', 0, hashCode('code'))).toBeNull();
	});

	it('clears a block and forgets its saved output', () => {
		const { registry, store } = setup();
		store.save('a.md', 0, { codeHash: 'h', exitCode: 0, durationMs: 1, savedAt: 1, lines: [] });
		const session = registry.sessionFor('a.md', 0, 'x');
		registry.clear('a.md', 0);
		expect(session.state.kind).toBe('idle');
		expect(store.find('a.md', 0, 'h')).toBeNull();
	});

	it('moves sessions and saved output when a note is renamed', () => {
		const { registry, store } = setup();
		store.save('a.md', 0, { codeHash: 'h', exitCode: 0, durationMs: 1, savedAt: 1, lines: [] });
		const session = registry.sessionFor('a.md', 0, 'x');
		registry.rename('a.md', 'b.md');
		expect(registry.sessionFor('b.md', 0, 'x')).toBe(session);
		expect(store.find('b.md', 0, 'h')).not.toBeNull();
	});

	it('stops and forgets the sessions of a deleted note', () => {
		const { registry, store } = setup();
		store.save('a.md', 0, { codeHash: 'h', exitCode: 0, durationMs: 1, savedAt: 1, lines: [] });
		registry.run('a.md', 0, 'java', 'x');
		const session = registry.sessionFor('a.md', 0, 'x');
		registry.removeNote('a.md');
		expect(store.find('a.md', 0, 'h')).toBeNull();
		expect(registry.sessionFor('a.md', 0, 'x')).not.toBe(session);
	});

	it('stops every running program when disposed', async () => {
		const { registry } = setup();
		registry.run('a.md', 0, 'java', 'x');
		registry.run('b.md', 0, 'java', 'x');
		await registry.disposeAll();
		expect(registry.runningCount()).toBe(0);
	});

	it('counts running programs', () => {
		const { registry } = setup();
		registry.run('a.md', 0, 'java', 'x');
		registry.run('a.md', 1, 'java', 'x');
		expect(registry.runningCount()).toBe(2);
	});

	it('stops running programs of notes that are no longer open, and keeps the others', async () => {
		const { registry } = setup();
		registry.run('open.md', 0, 'java', 'x');
		registry.run('closed.md', 0, 'java', 'x');
		registry.stopClosedNotes(new Set(['open.md']));
		await registry.sessionFor('closed.md', 0, 'x').settled();
		expect(registry.sessionFor('open.md', 0, 'x').state.kind).toBe('running');
		expect(registry.sessionFor('closed.md', 0, 'x').state.kind).not.toBe('running');
	});

	it('shows a run ended by a signal as failed after a restart', async () => {
		const { registry, started, store } = setup();
		registry.run('a.md', 0, 'java', 'code');
		started[0]?.finish({ kind: 'exited', exitCode: null, signal: 'SIGSEGV', durationMs: 4 });
		await registry.sessionFor('a.md', 0, 'code').settled();
		expect(store.find('a.md', 0, hashCode('code'))?.entry.signal).toBe('SIGSEGV');
		const again = setup();
		again.store.save('a.md', 0, store.find('a.md', 0, hashCode('code'))!.entry);
		expect(again.registry.sessionFor('a.md', 0, 'code').state).toMatchObject({
			kind: 'failed',
			signal: 'SIGSEGV',
		});
	});

	it('does not save the output of a run that ends after its note was deleted', async () => {
		const { registry, store } = setup();
		registry.run('a.md', 0, 'java', 'x');
		const session = registry.sessionFor('a.md', 0, 'x');
		registry.removeNote('a.md');
		await session.settled();
		expect(store.find('a.md', 0, hashCode('x'))).toBeNull();
	});

	it('actually stops programs when disposed', async () => {
		const { registry } = setup();
		registry.run('a.md', 0, 'java', 'x');
		const session = registry.sessionFor('a.md', 0, 'x');
		await registry.disposeAll();
		await session.settled();
		expect(session.state.kind).toBe('stopped');
	});

	it('saves a run that ends after its note was renamed under the new name', async () => {
		const { registry, store, started } = setup();
		registry.run('a.md', 0, 'java', 'x');
		registry.rename('a.md', 'b.md');
		started[0]?.finish({ kind: 'exited', exitCode: 0, signal: null, durationMs: 1 });
		await registry.sessionFor('b.md', 0, 'x').settled();
		expect(store.find('b.md', 0, hashCode('x'))).not.toBeNull();
		expect(store.find('a.md', 0, hashCode('x'))).toBeNull();
	});

	it('moves and stops the sessions of notes inside a renamed or deleted folder', async () => {
		const { registry } = setup();
		registry.run('dir/a.md', 0, 'java', 'x');
		const session = registry.sessionFor('dir/a.md', 0, 'x');
		registry.rename('dir', 'other');
		expect(registry.sessionFor('other/a.md', 0, 'x')).toBe(session);
		registry.removeNote('other');
		await session.settled();
		expect(session.state.kind).toBe('stopped');
		expect(registry.runningCount()).toBe(0);
	});

	it('does not clear a block while it runs', () => {
		const { registry, store } = setup();
		store.save('a.md', 0, { codeHash: 'h', exitCode: 0, durationMs: 1, savedAt: 1, lines: [] });
		registry.run('a.md', 0, 'java', 'x');
		registry.clear('a.md', 0);
		expect(store.find('a.md', 0, 'h')).not.toBeNull();
	});

	it('stops all programs and keeps the sessions', async () => {
		const { registry } = setup();
		registry.run('a.md', 0, 'java', 'x');
		const session = registry.sessionFor('a.md', 0, 'x');
		registry.stopAll();
		await session.settled();
		expect(session.state.kind).toBe('stopped');
		expect(registry.sessionFor('a.md', 0, 'x')).toBe(session);
	});

	it('stops one block without creating a session for a block that never ran', async () => {
		const { registry } = setup();
		registry.run('a.md', 0, 'java', 'x');
		const session = registry.sessionFor('a.md', 0, 'x');
		registry.stop('a.md', 0);
		await session.settled();
		expect(session.state.kind).toBe('stopped');
		registry.stop('b.md', 3);
		expect(registry.runningCount()).toBe(0);
	});

	it('saves the output of a run that unloading stopped', async () => {
		const { registry, store, started } = setup();
		registry.run('a.md', 0, 'java', 'x');
		started[0]?.listeners.onOutput('stdout', 'before unload\n');
		await registry.disposeAll();
		expect(store.find('a.md', 0, hashCode('x'))?.entry.lines).toEqual([
			{ stream: 'stdout', text: 'before unload' },
		]);
	});

	it('lets go of finished sessions of closed notes and brings their output back later', () => {
		const { registry, store } = setup();
		store.save('a.md', 0, {
			codeHash: hashCode('x'),
			exitCode: 0,
			durationMs: 1,
			savedAt: 1,
			lines: [{ stream: 'stdout', text: 'kept' }],
		});
		const first = registry.sessionFor('a.md', 0, 'x');
		registry.stopClosedNotes(new Set());
		const second = registry.sessionFor('a.md', 0, 'x');
		expect(second).not.toBe(first);
		expect(second.log.lines().map((line) => line.text)).toEqual(['kept']);
	});

	it('reads the output limit from the current settings for blocks that already exist', () => {
		const { registry, settings } = setup();
		const session = registry.sessionFor('a.md', 0, 'x');
		settings.maxOutputLines = 7;
		session.clear();
		session.log.write('stdout', 'a\n'.repeat(20));
		expect(session.log.lines()).toHaveLength(7);
	});

	it('keeps a session that a bar still shows when its note counts as closed', () => {
		const { registry } = setup();
		const session = registry.sessionFor('a.md', 0, 'x');
		registry.hold('a.md', 0);
		registry.stopClosedNotes(new Set());
		expect(registry.sessionFor('a.md', 0, 'x')).toBe(session);
	});

	it('lets go of a failed start when its note is closed and no bar shows it', async () => {
		const { registry, started } = setup();
		registry.run('a.md', 0, 'java', 'x');
		const session = registry.sessionFor('a.md', 0, 'x');
		started[0]?.finish({
			kind: 'failed-to-start',
			reason: 'command-not-found',
			program: 'java',
			message: 'missing',
		});
		await session.settled();
		registry.stopClosedNotes(new Set());
		expect(registry.sessionFor('a.md', 0, 'x')).not.toBe(session);
	});

	it('does not remove what a folder rename moved when the notes inside are renamed after it', () => {
		const { registry } = setup();
		registry.run('dirA/x.md', 0, 'java', 'x');
		const session = registry.sessionFor('dirA/x.md', 0, 'x');
		registry.rename('dirA', 'dirB');
		registry.rename('dirA/x.md', 'dirB/x.md');
		expect(registry.sessionFor('dirB/x.md', 0, 'x')).toBe(session);
		expect(session.state.kind).toBe('running');
	});

	it('does not remove what a note rename moved when the folder is renamed after it', () => {
		const { registry } = setup();
		registry.run('dirA/x.md', 0, 'java', 'x');
		const session = registry.sessionFor('dirA/x.md', 0, 'x');
		registry.rename('dirA/x.md', 'dirB/x.md');
		registry.rename('dirA', 'dirB');
		expect(registry.sessionFor('dirB/x.md', 0, 'x')).toBe(session);
		expect(session.state.kind).toBe('running');
	});

	it('saves what a running program printed so far when asked to snapshot', () => {
		const { registry, store, started } = setup();
		registry.run('a.md', 0, 'java', 'code');
		started[0]?.listeners.onOutput('stdout', 'so far\n');
		registry.snapshotRunning();
		expect(store.find('a.md', 0, hashCode('code'))?.entry).toMatchObject({
			exitCode: null,
			lines: [{ stream: 'stdout', text: 'so far' }],
		});
	});

	it('says whether a snapshot stored anything', () => {
		const { registry } = setup();
		expect(registry.snapshotRunning()).toBe(false);
		registry.run('a.md', 0, 'java', 'code');
		expect(registry.snapshotRunning()).toBe(true);
	});

	it('saves how long a program ran when the plugin unloads', () => {
		const { registry, store, clock } = setup();
		clock.now = 5000;
		registry.run('a.md', 0, 'java', 'code');
		clock.now = 12_500;
		registry.snapshotRunning();
		expect(store.find('a.md', 0, hashCode('code'))?.entry.durationMs).toBe(7500);
	});

	it('stops the program of a closed note once, however often the notes are checked', () => {
		const { registry, stops } = setup();
		registry.run('a.md', 0, 'java', 'x');
		registry.stopClosedNotes(new Set());
		registry.stopClosedNotes(new Set());
		registry.stopClosedNotes(new Set());
		expect(stops()).toBe(1);
	});

	it('stops a session that a move replaces', async () => {
		const { registry } = setup();
		registry.run('b.md', 0, 'java', 'x');
		const displaced = registry.sessionFor('b.md', 0, 'x');
		const moving = registry.sessionFor('a.md', 0, 'x');
		registry.rename('a.md', 'b.md');
		await displaced.settled();
		expect(displaced.state.kind).toBe('stopped');
		expect(registry.sessionFor('b.md', 0, 'x')).toBe(moving);
	});

	it('still lets go of a session that was renamed while its stop was pending', async () => {
		const { registry } = setup();
		registry.run('a.md', 0, 'java', 'x');
		const session = registry.sessionFor('a.md', 0, 'x');
		registry.stopClosedNotes(new Set());
		registry.rename('a.md', 'b.md');
		await session.settled();
		await vi.waitFor(() => expect(registry.sessionFor('b.md', 0, 'x')).not.toBe(session));
	});

	it('does not stop a running program that a bar still shows', () => {
		const { registry, stops } = setup();
		registry.run('a.md', 0, 'java', 'x');
		registry.hold('a.md', 0);
		registry.stopClosedNotes(new Set());
		expect(stops()).toBe(0);
	});

	it('keeps a renamed session that a bar shows under the old name', async () => {
		const { registry } = setup();
		const session = registry.sessionFor('a.md', 0, 'x');
		registry.hold('a.md', 0);
		registry.rename('a.md', 'b.md');
		registry.stopClosedNotes(new Set());
		expect(registry.sessionFor('b.md', 0, 'x')).toBe(session);
	});

	it('stops a later run of the same block after an earlier stop settled', async () => {
		const { registry, stops } = setup();
		registry.run('a.md', 0, 'java', 'x');
		const session = registry.sessionFor('a.md', 0, 'x');
		registry.stopClosedNotes(new Set());
		await session.settled();
		await vi.waitFor(() => expect(registry.sessionFor('a.md', 0, 'x')).not.toBe(session));
		registry.run('a.md', 0, 'java', 'x');
		registry.stopClosedNotes(new Set());
		expect(stops()).toBe(2);
	});

	it('lets go of a session again after its bars are gone', () => {
		const { registry } = setup();
		const session = registry.sessionFor('a.md', 0, 'x');
		const release = registry.hold('a.md', 0);
		registry.stopClosedNotes(new Set());
		expect(registry.sessionFor('a.md', 0, 'x')).toBe(session);
		release();
		release();
		registry.stopClosedNotes(new Set());
		expect(registry.sessionFor('a.md', 0, 'x')).not.toBe(session);
	});

	it('leaves running programs alone when only idle sessions are to be let go', () => {
		const { registry, stops } = setup();
		registry.run('a.md', 0, 'java', 'x');
		registry.stopClosedNotes(new Set(), false);
		expect(stops()).toBe(0);
	});

	it('tries to stop a program again when an earlier stop did not end it', async () => {
		const { registry, stops } = setup({ stuckBlocks: ['stuck'] });
		registry.run('a.md', 0, 'java', 'stuck');
		registry.stopClosedNotes(new Set());
		await Promise.resolve();
		await Promise.resolve();
		registry.stopClosedNotes(new Set());
		expect(stops()).toBe(2);
	});

	it('does not wait for a program that survives its stop when unloading', async () => {
		const { registry, timers } = setup({ stuckBlocks: ['stuck'] });
		registry.run('a.md', 0, 'java', 'stuck');
		registry.run('b.md', 0, 'java', 'fine');
		const stuck = registry.sessionFor('a.md', 0, 'stuck');
		const fine = registry.sessionFor('b.md', 0, 'fine');
		const done = vi.fn();
		void registry.disposeAll().then(done);
		await vi.waitFor(() => expect(timers.some((timer) => timer.delay === 3000)).toBe(true));
		expect(done).not.toHaveBeenCalled();
		timers.filter((timer) => timer.delay === 3000).forEach((timer) => timer.task());
		await vi.waitFor(() => expect(done).toHaveBeenCalled());
		expect(registry.sessionFor('a.md', 0, 'stuck')).not.toBe(stuck);
		expect(registry.sessionFor('b.md', 0, 'fine')).not.toBe(fine);
	});

	it('lets a finished run be disposed at once while another one is stuck', async () => {
		const { registry, store } = setup({ stuckBlocks: ['stuck'] });
		registry.run('a.md', 0, 'java', 'stuck');
		registry.run('b.md', 0, 'java', 'fine');
		void registry.disposeAll();
		await vi.waitFor(() =>
			expect(store.find('b.md', 0, hashCode('fine'))?.entry.exitCode).toBeNull(),
		);
		expect(registry.runningCount()).toBe(1);
	});

	it('saves a finished run whose bar went away before the save continuation', async () => {
		const { registry, started, store } = setup();
		registry.sessionFor('a.md', 0, 'code');
		const release = registry.hold('a.md', 0);
		registry.run('a.md', 0, 'java', 'code');
		const session = registry.sessionFor('a.md', 0, 'code');
		started[0]?.finish({ kind: 'exited', exitCode: 0, signal: null, durationMs: 3 });
		await new Promise<void>((resolve) => {
			const unsubscribe = session.subscribe((event) => {
				if (event.kind === 'state' && event.state.kind === 'finished') {
					unsubscribe();
					resolve();
				}
			});
		});
		release();
		registry.stopClosedNotes(new Set());
		await vi.waitFor(() =>
			expect(store.find('a.md', 0, hashCode('code'))?.entry.exitCode).toBe(0),
		);
		await Promise.resolve();
		expect(registry.sessionFor('a.md', 0, 'code')).not.toBe(session);
	});

	it('saves the output of a run that ended before its save when the plugin unloads', async () => {
		const { registry, started, store } = setup();
		registry.run('a.md', 0, 'java', 'code');
		const session = registry.sessionFor('a.md', 0, 'code');
		started[0]?.listeners.onOutput('stdout', 'last words\n');
		started[0]?.finish({ kind: 'exited', exitCode: 0, signal: null, durationMs: 3 });
		await new Promise<void>((resolve) => {
			const unsubscribe = session.subscribe((event) => {
				if (event.kind === 'state' && event.state.kind === 'finished') {
					unsubscribe();
					resolve();
				}
			});
		});
		registry.snapshotRunning();
		expect(store.find('a.md', 0, hashCode('code'))?.entry).toMatchObject({
			exitCode: 0,
			lines: [{ stream: 'stdout', text: 'last words' }],
		});
	});

	it('keeps the session of a note that was opened again before its stopped run was saved', async () => {
		const { registry, open } = setup();
		registry.run('a.md', 0, 'java', 'code');
		const session = registry.sessionFor('a.md', 0, 'code');
		registry.stopClosedNotes(new Set());
		open.add('a.md');
		await session.settled();
		await new Promise<void>((resolve) => setTimeout(resolve, 0));
		expect(registry.sessionFor('a.md', 0, 'code')).toBe(session);
	});

	it('uses a changed waiting delay on a session that already exists', () => {
		const { registry, started, settings, timers, clock } = setup();
		registry.run('a.md', 0, 'java', 'code');
		const session = registry.sessionFor('a.md', 0, 'code');
		settings.waitingMilliseconds = 250;
		started[0]?.listeners.onOutput('stdout', 'name? ');
		const waiting = timers.find((timer) => timer.delay === 250);
		expect(waiting).toBeDefined();
		clock.now = 250;
		waiting?.task();
		expect(session.state).toMatchObject({ kind: 'running', waitingForInput: true });
	});

	it('registers one completion handler per run however often a stuck run is checked', async () => {
		const { registry } = setup({ stuckBlocks: ['stuck'] });
		registry.run('a.md', 0, 'java', 'stuck');
		const session = registry.sessionFor('a.md', 0, 'stuck');
		// A fake that never settles, like the stuck run, and counts every handler put on it.
		const counting = new CountingPromise(() => undefined);
		session.settled = () => counting;
		for (let attempt = 0; attempt < 20; attempt++) {
			registry.stopClosedNotes(new Set());
			await Promise.resolve();
			await Promise.resolve();
		}
		expect(counting.handlers).toBe(1);
	});
});

describe('SessionRegistry.runAndWait', () => {
	it('is ok when the block ends with exit code 0', async () => {
		const { registry, started } = setup();
		const done = registry.runAndWait('a.md', 0, 'python', 'print(1)');
		started[0]?.finish({ kind: 'exited', exitCode: 0, signal: null, durationMs: 1 });
		expect(await done).toBe('ok');
	});

	it('is failed when the block ends with another exit code', async () => {
		const { registry, started } = setup();
		const done = registry.runAndWait('a.md', 0, 'python', 'x');
		started[0]?.finish({ kind: 'exited', exitCode: 1, signal: null, durationMs: 1 });
		expect(await done).toBe('failed');
	});

	it('is not-run when the block was stopped', async () => {
		const { registry, started } = setup();
		const done = registry.runAndWait('a.md', 0, 'python', 'x');
		started[0]?.finish({ kind: 'stopped', durationMs: 1 });
		expect(await done).toBe('not-run');
	});

	it('is not-run for an unknown language, even after the block ran before', async () => {
		const { registry, started } = setup();
		const first = registry.runAndWait('a.md', 0, 'python', 'x');
		started[0]?.finish({ kind: 'exited', exitCode: 0, signal: null, durationMs: 1 });
		expect(await first).toBe('ok');
		expect(await registry.runAndWait('a.md', 0, 'nope', 'x')).toBe('not-run');
		expect(started).toHaveLength(1);
	});

	it('is not-run for a block that already runs', async () => {
		const { registry, started } = setup();
		void registry.runAndWait('a.md', 1, 'python', 'x');
		expect(await registry.runAndWait('a.md', 1, 'python', 'x')).toBe('not-run');
		expect(started).toHaveLength(1);
	});
});
