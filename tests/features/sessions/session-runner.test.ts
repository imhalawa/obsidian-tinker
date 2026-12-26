import { describe, expect, it } from 'vitest';
import type { RunHandle, RunListeners, RunRequest, RunResult } from '../../../src/features/runner';
import {
	SessionStartError,
	type ManagedSession,
	type QueueBlock,
	type QueuedRun,
	type QueueState,
	type RunEvent,
	type RunOutcome,
	type SessionManager,
} from '../../../src/features/session';
import { createSessionRunner } from '../../../src/features/sessions';

const request: RunRequest = {
	entry: { key: 'java', command: 'java {file}', extension: 'java' },
	code: 'int x = 1;',
	workingDirectory: '/vault',
	tempRoot: '/tmp',
};

const target = { note: 'a.md', blockId: 'block-0' };

interface Queued {
	block: QueueBlock;
	settle: (outcome: RunOutcome) => void;
}

/** A session manager whose sessions and queue only record what they are told. */
function setup(options: { refuseFirst?: RunOutcome } = {}) {
	const log: string[] = [];
	const queued: Queued[] = [];
	const refusals = options.refuseFirst ? [options.refuseFirst] : [];
	let startError: unknown;
	let startGate: Promise<void> | undefined;
	let sessionRequests = 0;
	let clock = 100;
	const waitingIds = new Set<string>();
	const managed: ManagedSession = {
		note: 'a.md',
		language: 'java',
		session: {
			pid: 1,
			state: 'idle',
			run: () => Promise.reject(new Error('the queue runs blocks')),
			sendInput: (text) => log.push(`input ${text}`),
			endInput: () => log.push('end input'),
			interrupt: () => log.push('interrupt'),
			stop: () => Promise.resolve(),
			ended: Promise.resolve(),
		},
		queue: {
			enqueue: (block): QueuedRun => {
				const refusal = refusals.shift();
				if (refusal) {
					return {
						id: block.id,
						state: () => 'cancelled',
						outcome: Promise.resolve(refusal),
					};
				}
				let settle: (outcome: RunOutcome) => void = () => undefined;
				const outcome = new Promise<RunOutcome>((resolve) => (settle = resolve));
				queued.push({ block, settle });
				log.push(`enqueue ${block.id} ${block.code}`);
				return { id: block.id, state: () => 'running', outcome };
			},
			cancelWaiting: (id) => {
				log.push(`cancel ${id}`);
				const found = queued.find((entry) => entry.block.id === id);
				if (!found || !waitingIds.has(id)) return false;
				found.settle({ kind: 'cancelled' });
				return true;
			},
			cancelAllWaiting: () => undefined,
			runAll: () => Promise.resolve([]),
			busy: () => false,
			stop: () => Promise.resolve(),
		},
	};
	const manager: SessionManager = {
		sessionFor: (note, language) => {
			sessionRequests++;
			log.push(`session ${note} ${language}`);
			return (startGate ?? Promise.resolve()).then(() => {
				if (startError === undefined) return managed;
				return Promise.resolve().then(() => {
					throw startError;
				});
			});
		},
		restart: () => Promise.resolve(managed),
		stopSession: (note, language) => {
			log.push(`stop session ${note} ${language}`);
			for (const entry of queued) entry.settle({ kind: 'session-ended', cause: 'stopped' });
			return Promise.resolve();
		},
		stopNote: () => Promise.resolve(),
		stopAll: () => Promise.resolve(),
		stopIdleOutside: () => Promise.resolve(),
		cancelStart: (note, language) => void log.push(`cancel start ${note} ${language}`),
		sessions: () => [],
	};
	const runner = createSessionRunner({
		manager: () => manager,
		scheduler: { now: () => clock, setTimer: () => 0, clearTimer: () => undefined },
	});
	const output: string[] = [];
	const flags: string[] = [];
	const listeners: RunListeners = {
		onOutput: (stream, text) => output.push(`${stream}:${text}`),
		onWaitingForTurn: (waiting) => flags.push(`waiting ${waiting}`),
		onInputRequested: () => flags.push('input requested'),
		onInterruptIgnored: () => flags.push('interrupt ignored'),
	};
	const begin = (given: typeof target = target): RunHandle =>
		runner.start(given, request, listeners);
	return {
		runner,
		begin,
		log,
		output,
		flags,
		queued,
		waitingIds,
		sessionRequests: () => sessionRequests,
		failToStart: (error: unknown) => (startError = error),
		/** The session takes its time to start. Call the result to let it up. */
		holdStart: (): (() => void) => {
			let release: () => void = () => undefined;
			startGate = new Promise<void>((resolve) => (release = resolve));
			return release;
		},
		refuseNext: (outcome: RunOutcome) => refusals.push(outcome),
		tick: (milliseconds: number) => (clock += milliseconds),
		/** Lets the handle reach the queue. */
		reached: async () => {
			for (let turn = 0; turn < 10; turn++) await Promise.resolve();
		},
		event: (event: RunEvent, index = 0) => queued[index]?.block.onEvent(event),
		finish: (outcome: RunOutcome, index = 0) => queued[index]?.settle(outcome),
		queueState: (state: QueueState, blockId = 'block-0') =>
			runner.listener.onQueueStateChange('a.md', 'java', blockId, state),
	};
}

const finishedResult = (handle: RunHandle): Promise<RunResult> => handle.result;

describe('session runner: starting a block', () => {
	it('sends the code to the session of the note and the Java language', async () => {
		const { begin, log, reached } = setup();
		begin();
		await reached();
		expect(log).toEqual(['session a.md java', 'enqueue block-0 int x = 1;']);
	});

	it('tells the block that it reports input requests and can be interrupted', () => {
		const { begin } = setup();
		const handle = begin();
		expect(handle.reportsInputRequests).toBe(true);
		expect(typeof handle.interrupt).toBe('function');
	});
});

describe('session runner: what the block shows', () => {
	it('shows what the block prints, on the stream it chose', async () => {
		const { begin, reached, event, output } = setup();
		begin();
		await reached();
		event({ type: 'out', stream: 'stdout', text: 'hello\n' });
		event({ type: 'out', stream: 'stderr', text: 'oops\n' });
		expect(output).toEqual(['stdout:hello\n', 'stderr:oops\n']);
	});

	it('shows the plain text of a value on a line of its own', async () => {
		const { begin, reached, event, output } = setup();
		begin();
		await reached();
		event({ type: 'value', bundle: { 'text/plain': '42' } });
		event({ type: 'out', stream: 'stdout', text: 'half' });
		event({ type: 'value', bundle: { 'text/plain': '7' } });
		expect(output).toEqual(['stdout:42\n', 'stdout:half', 'stdout:\n', 'stdout:7\n']);
	});

	it('ignores a value that has no plain text, and rich output for now', async () => {
		const { begin, reached, event, output } = setup();
		begin();
		await reached();
		event({ type: 'value', bundle: { 'image/png': 'AAAA' } });
		event({ type: 'show', bundle: { 'text/plain': 'x' } });
		event({ type: 'clear' });
		expect(output).toEqual([]);
	});

	it('shows an error as text on the error stream', async () => {
		const { begin, reached, event, output } = setup();
		begin();
		await reached();
		event({ type: 'error', kind: 'CompileError', line: 2, text: 'cannot find symbol' });
		expect(output).toEqual(['stderr:cannot find symbol\n']);
	});

	it('does not add a second line break to an error that ends with one', async () => {
		const { begin, reached, event, output } = setup();
		begin();
		await reached();
		event({ type: 'error', kind: 'x', text: 'bad\n' });
		expect(output).toEqual(['stderr:bad\n']);
	});

	it('asks for input when the block does, without guessing from the output', async () => {
		const { begin, reached, event, flags, output } = setup();
		begin();
		await reached();
		event({ type: 'out', stream: 'stdout', text: 'name? ' });
		expect(flags).toEqual([]);
		event({ type: 'need-input' });
		expect(flags).toEqual(['input requested']);
		expect(output).toEqual(['stdout:name? ']);
	});
});

describe('session runner: how the block ends', () => {
	it('finishes with the run number and the time the driver measured', async () => {
		const { begin, reached, finish } = setup();
		const handle = begin();
		await reached();
		finish({ kind: 'done', ok: true, n: 3, ms: 420 });
		expect(await finishedResult(handle)).toEqual({
			kind: 'exited',
			exitCode: 0,
			signal: null,
			durationMs: 420,
			runNumber: 3,
		});
	});

	it('uses the time since the start when the driver gave none', async () => {
		const { begin, reached, finish, tick } = setup();
		const handle = begin();
		await reached();
		tick(250);
		finish({ kind: 'done', ok: true });
		expect(await finishedResult(handle)).toEqual({
			kind: 'exited',
			exitCode: 0,
			signal: null,
			durationMs: 250,
		});
	});

	it('fails when the driver says the block failed', async () => {
		const { begin, reached, finish } = setup();
		const handle = begin();
		await reached();
		finish({ kind: 'done', ok: false, n: 2, ms: 5 });
		expect(await finishedResult(handle)).toMatchObject({
			kind: 'exited',
			exitCode: null,
			signal: null,
			runNumber: 2,
		});
	});

	it('says a block was interrupted when the driver reports an Interrupted error', async () => {
		const { begin, reached, event, finish, output } = setup();
		const handle = begin();
		await reached();
		event({ type: 'out', stream: 'stdout', text: 'started\n' });
		event({
			type: 'error',
			kind: 'Interrupted',
			line: 3,
			text: 'Interrupted\n    at (block 1, line 3)',
		});
		finish({ kind: 'done', ok: false, n: 1, ms: 1200 });
		expect(await finishedResult(handle)).toEqual({
			kind: 'interrupted',
			durationMs: 1200,
			runNumber: 1,
		});
		expect(output).toEqual(['stdout:started\n']);
	});

	it('treats an exception of the user named Interrupted as a failure, with its text', async () => {
		const { begin, reached, event, finish, output } = setup();
		const handle = begin();
		await reached();
		const text = 'Interrupted: boom\n    at $JShell$3.do_it$(block 1, line 1)';
		event({ type: 'error', kind: 'Interrupted', line: 1, text });
		finish({ kind: 'done', ok: false, n: 1, ms: 5 });
		expect(await finishedResult(handle)).toMatchObject({
			kind: 'exited',
			exitCode: null,
			signal: null,
		});
		expect(output).toEqual([`stderr:${text}\n`]);
	});

	it('keeps the note that follows an interrupt, without the trace', async () => {
		const { begin, reached, event, finish, output } = setup();
		const handle = begin();
		await reached();
		event({
			type: 'error',
			kind: 'Interrupted',
			text: 'Interrupted\n    at (block 1, line 3)\nSome threads are still running.',
		});
		finish({ kind: 'done', ok: false, n: 1, ms: 5 });
		await finishedResult(handle);
		expect(output).toEqual(['stderr:Some threads are still running.\n']);
	});

	it('fails when the block reported an error, even if the driver says it is done', async () => {
		const { begin, reached, event, finish } = setup();
		const handle = begin();
		await reached();
		event({ type: 'error', kind: 'x', text: 'bad' });
		finish({ kind: 'done', ok: true, n: 1, ms: 1 });
		expect(await finishedResult(handle)).toMatchObject({ exitCode: null, signal: null });
	});

	it('says the variables are lost when the session ended during the block', async () => {
		const { begin, reached, finish, tick } = setup();
		const handle = begin();
		await reached();
		tick(90);
		finish({ kind: 'session-ended', cause: 'died' });
		expect(await finishedResult(handle)).toEqual({
			kind: 'stopped',
			durationMs: 90,
			variablesLost: true,
		});
	});

	it.each<[string, RunOutcome, string]>([
		[
			'a block that is too large',
			{ kind: 'rejected', reason: 'too-large' },
			'This block is too large to run.',
		],
		[
			'a block that is already queued',
			{ kind: 'rejected', reason: 'duplicate-id' },
			'This block is already queued.',
		],
		['a busy session', { kind: 'rejected', reason: 'busy' }, 'The session is busy. Try again.'],
	])('cannot start for %s', async (_name, outcome, word) => {
		const { begin, reached, finish } = setup();
		const handle = begin();
		await reached();
		finish(outcome);
		expect(await finishedResult(handle)).toMatchObject({
			kind: 'failed-to-start',
			reason: 'other',
			message: word,
		});
	});
});

describe('session runner: the turn of the block', () => {
	it('waits while the queue says so and runs when its turn comes', async () => {
		const { begin, reached, queueState, flags } = setup();
		begin();
		await reached();
		queueState('waiting');
		queueState('running');
		expect(flags).toEqual(['waiting true', 'waiting false']);
	});

	it('does not say it stopped waiting when it never waited', async () => {
		const { begin, reached, queueState, flags } = setup();
		begin();
		await reached();
		queueState('running');
		expect(flags).toEqual([]);
	});

	it('ignores the queue state of other blocks and notes', async () => {
		const { begin, reached, runner, queueState, flags } = setup();
		begin();
		await reached();
		queueState('waiting', 'block-9');
		runner.listener.onQueueStateChange('b.md', 'java', 'block-0', 'waiting');
		expect(flags).toEqual([]);
	});

	it('takes only a waiting block out of the queue when it is stopped, and keeps the session', async () => {
		const { begin, reached, queueState, waitingIds, log } = setup();
		const handle = begin();
		await reached();
		waitingIds.add('block-0');
		queueState('waiting');
		await handle.stop();
		expect(log).toContain('cancel block-0');
		expect(log.some((line) => line.startsWith('stop session'))).toBe(false);
		expect(await finishedResult(handle)).toMatchObject({ kind: 'stopped' });
		expect(await finishedResult(handle)).not.toHaveProperty('variablesLost');
	});

	it('says the variables are lost when another stop took the waiting block out', async () => {
		const { begin, reached, queueState, finish } = setup();
		const handle = begin();
		await reached();
		queueState('waiting');
		finish({ kind: 'cancelled' });
		expect(await finishedResult(handle)).toMatchObject({
			kind: 'stopped',
			variablesLost: true,
		});
	});
});

describe('session runner: stop, interrupt and input', () => {
	it('stops the whole session of the note and language', async () => {
		const { begin, reached, queueState, log } = setup();
		const handle = begin();
		await reached();
		queueState('running');
		await handle.stop();
		expect(log).toContain('stop session a.md java');
		expect(await finishedResult(handle)).toMatchObject({
			kind: 'stopped',
			variablesLost: true,
		});
	});

	it('does not send the block when it is stopped before the session is ready', async () => {
		const { begin, log } = setup();
		const handle = begin();
		await handle.stop();
		expect(await finishedResult(handle)).toMatchObject({ kind: 'stopped' });
		expect(log.some((line) => line.startsWith('enqueue'))).toBe(false);
	});

	it('sends a typed line without its line break', async () => {
		const { begin, reached, queueState, log } = setup();
		const handle = begin();
		await reached();
		queueState('running');
		handle.writeInput('Ada\n');
		expect(log).toContain('input Ada');
	});

	it('ends the input when asked', async () => {
		const { begin, reached, queueState, log } = setup();
		const handle = begin();
		await reached();
		queueState('running');
		handle.closeInput();
		expect(log).toContain('end input');
	});

	it('drops input that comes before the block runs', async () => {
		const { begin, reached, queueState, log } = setup();
		const handle = begin();
		await reached();
		queueState('waiting');
		handle.writeInput('Ada\n');
		handle.closeInput();
		expect(log.filter((line) => line.startsWith('input') || line === 'end input')).toEqual([]);
	});

	it('interrupts only a block that runs', async () => {
		const { begin, reached, queueState, log } = setup();
		const handle = begin();
		await reached();
		queueState('waiting');
		handle.interrupt?.();
		queueState('running');
		handle.interrupt?.();
		expect(log.filter((line) => line === 'interrupt')).toHaveLength(1);
	});

	it('tells the running block that the interrupt was ignored', async () => {
		const { begin, reached, queueState, runner, flags } = setup();
		begin();
		await reached();
		queueState('running');
		runner.listener.onNotice('a.md', 'java', { type: 'interrupt-ignored' });
		expect(flags).toEqual(['interrupt ignored']);
	});

	it('does not tell a block of another note that the interrupt was ignored', async () => {
		const { begin, reached, queueState, runner, flags } = setup();
		begin();
		await reached();
		queueState('running');
		runner.listener.onNotice('b.md', 'java', { type: 'interrupt-ignored' });
		runner.listener.onNotice('a.md', 'java', {
			type: 'bad-line',
			reason: 'not-json',
			count: 1,
		});
		expect(flags).toEqual([]);
	});
});

describe('session runner: a session that cannot start', () => {
	it('shows the message of the Java check as it is', async () => {
		const { begin, failToStart } = setup();
		failToStart(new SessionStartError('requirements', 'Tinker needs Java 11 or newer.'));
		const handle = begin();
		expect(await finishedResult(handle)).toEqual({
			kind: 'failed-to-start',
			reason: 'requirements',
			program: 'java',
			message: 'Tinker needs Java 11 or newer.',
		});
	});

	it('names the missing command', async () => {
		const { begin, failToStart } = setup();
		failToStart(new SessionStartError('command-not-found', 'spawn nope ENOENT'));
		expect(await finishedResult(begin())).toMatchObject({
			reason: 'command-not-found',
			program: 'java',
		});
	});

	it.each([
		['a timeout', new SessionStartError('timeout', 'The Java session did not become ready.')],
		['a driver that crashed', new SessionStartError('driver-crashed', 'It stopped.')],
		['an unexpected error', new Error('boom')],
		['something that is not an error', 'text'],
	])('says why for %s', async (_name, error) => {
		const { begin, failToStart } = setup();
		failToStart(error);
		expect(await finishedResult(begin())).toMatchObject({
			kind: 'failed-to-start',
			reason: 'other',
			program: 'java',
		});
	});
});

describe('session runner: a session that ended just before the block came', () => {
	it('asks the manager for a new session once', async () => {
		const { begin, reached, queued, sessionRequests } = setup({
			refuseFirst: { kind: 'rejected', reason: 'ended' },
		});
		begin();
		await reached();
		expect(sessionRequests()).toBe(2);
		expect(queued).toHaveLength(1);
	});

	it('gives up when the new session ends as well', async () => {
		const { begin, refuseNext, sessionRequests, reached } = setup({
			refuseFirst: { kind: 'rejected', reason: 'ended' },
		});
		refuseNext({ kind: 'rejected', reason: 'ended' });
		const handle = begin();
		await reached();
		expect(await finishedResult(handle)).toMatchObject({
			kind: 'failed-to-start',
			message: 'The session ended. Run the block again.',
		});
		expect(sessionRequests()).toBe(2);
	});

	it('does not start a block that waited while the session ended in a new session', async () => {
		const { begin, reached, queueState, finish } = setup();
		const handle = begin();
		await reached();
		queueState('waiting');
		finish({ kind: 'rejected', reason: 'ended' });
		expect(await finishedResult(handle)).toMatchObject({
			kind: 'stopped',
			variablesLost: true,
		});
	});
});

describe('session runner: stop while the session starts', () => {
	it('stops the block at once and asks the manager to drop the start', async () => {
		const { begin, holdStart, log } = setup();
		const release = holdStart();
		const handle = begin();
		await handle.stop();
		expect(await finishedResult(handle)).toMatchObject({ kind: 'stopped' });
		expect(await finishedResult(handle)).not.toHaveProperty('variablesLost');
		expect(log).toContain('cancel start a.md java');
		release();
	});

	it('does not send the block when the session comes up later', async () => {
		const { begin, holdStart, reached, log } = setup();
		const release = holdStart();
		const handle = begin();
		await handle.stop();
		release();
		await reached();
		expect(log.some((line) => line.startsWith('enqueue'))).toBe(false);
	});

	it('does not ask the manager to drop a session that is up', async () => {
		const { begin, reached, queueState, log } = setup();
		const handle = begin();
		await reached();
		queueState('running');
		await handle.stop();
		expect(log.some((line) => line.startsWith('cancel start'))).toBe(false);
	});
});

describe('session runner: news from the session', () => {
	it('adds output that came after the block to the block that runs', async () => {
		const { begin, reached, queueState, runner, output } = setup();
		begin();
		await reached();
		queueState('running');
		runner.listener.onNotice('a.md', 'java', {
			type: 'late-output',
			stream: 'stderr',
			text: 'from a thread\n',
		});
		expect(output).toEqual(['stderr:from a thread\n']);
	});

	it('does not show late output in a block of another note, or one that waits', async () => {
		const { begin, reached, queueState, runner, output } = setup();
		begin();
		await reached();
		queueState('waiting');
		const late = { type: 'late-output', stream: 'stdout', text: 'x\n' } as const;
		runner.listener.onNotice('a.md', 'java', late);
		queueState('running');
		runner.listener.onNotice('b.md', 'java', late);
		expect(output).toEqual([]);
	});

	it('ignores late output when no block runs', () => {
		const { runner, output } = setup();
		runner.listener.onNotice('a.md', 'java', {
			type: 'late-output',
			stream: 'stdout',
			text: 'x\n',
		});
		expect(output).toEqual([]);
	});

	const died = {
		type: 'session-died',
		cause: 'exited',
		message: 'The Java session ended.',
		stderrLines: [],
	} as const;

	it('tells the next block that the session ended on its own while no block ran', async () => {
		const { begin, runner, output, reached } = setup();
		runner.listener.onNotice('a.md', 'java', died);
		begin();
		await reached();
		expect(output).toEqual([
			'stderr:The Java session ended on its own. Variables were lost.\n',
		]);
	});

	it('does not tell a block of another note', async () => {
		const { begin, runner, output, reached } = setup();
		runner.listener.onNotice('b.md', 'java', died);
		begin();
		await reached();
		expect(output).toEqual([]);
	});

	it('tells only the first block that comes after', async () => {
		const { begin, runner, output, reached } = setup();
		runner.listener.onNotice('a.md', 'java', died);
		begin();
		begin({ note: 'a.md', blockId: 'block-1' });
		await reached();
		expect(output).toEqual([
			'stderr:The Java session ended on its own. Variables were lost.\n',
		]);
	});

	it('does not add the note when the session died during a block', async () => {
		const { begin, reached, queueState, runner, output, finish } = setup();
		const first = begin();
		await reached();
		queueState('running');
		runner.listener.onNotice('a.md', 'java', died);
		finish({ kind: 'session-ended', cause: 'died' });
		await finishedResult(first);
		begin({ note: 'a.md', blockId: 'block-1' });
		await reached();
		expect(output).toEqual([]);
	});

	it('forgets that the session died once the session was restarted', async () => {
		const { begin, reached, runner, output } = setup();
		runner.listener.onNotice('a.md', 'java', died);
		runner.listener.onSessionEnded('a.md', 'java', 'restarted');
		begin();
		await reached();
		expect(output).toEqual([]);
	});
});
