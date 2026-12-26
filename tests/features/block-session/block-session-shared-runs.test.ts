import { describe, expect, it } from 'vitest';
import { BlockSession, type Scheduler } from '../../../src/features/block-session';
import type { RunHandle, RunListeners, RunRequest, RunResult } from '../../../src/features/runner';

/** A run in a session: the handle says itself when the block waits for input. */
function setup() {
	let time = 0;
	const timers: (() => void)[] = [];
	const scheduler: Scheduler = {
		now: () => time,
		setTimer: (task) => (timers.push(task), timers.length),
		clearTimer: () => undefined,
	};
	let listeners: RunListeners = { onOutput: () => undefined };
	let finish: (result: RunResult) => void = () => undefined;
	const calls = { interrupts: 0, stops: 0, starts: 0 };
	const request: RunRequest = {
		entry: { key: 'java', command: 'java {file}', extension: 'java' },
		code: 'x',
		workingDirectory: '/w',
		tempRoot: '/t',
	};
	const withInterrupt = { value: true };
	const duringStart: { call: ((given: RunListeners) => void) | null } = { call: null };
	const session = new BlockSession({
		start: (_request, given) => {
			calls.starts++;
			listeners = given;
			duringStart.call?.(given);
			const handle: RunHandle = {
				workDirectory: '',
				result: new Promise((resolve) => (finish = resolve)),
				writeInput: () => undefined,
				closeInput: () => undefined,
				stop: () => {
					calls.stops++;
					finish({ kind: 'stopped', durationMs: 0, variablesLost: true });
					return Promise.resolve();
				},
				reportsInputRequests: true,
				...(withInterrupt.value ? { interrupt: () => void calls.interrupts++ } : {}),
			};
			return handle;
		},
		scheduler,
		waitingAfterMilliseconds: 400,
		maxLines: 100,
	});
	return {
		session,
		request,
		calls,
		starts: () => calls.starts,
		timers,
		withInterrupt,
		duringStart,
		listeners: () => listeners,
		setTime: (value: number) => (time = value),
		end: async (result: RunResult) => {
			finish(result);
			await session.settled();
		},
	};
}

describe('BlockSession for a run in a session', () => {
	it('is waiting for its turn and running when the turn comes', () => {
		const { session, request, listeners, setTime } = setup();
		session.run(request);
		listeners().onWaitingForTurn?.(true);
		expect(session.state).toEqual({ kind: 'waiting' });
		expect(session.active).toBe(true);
		setTime(900);
		listeners().onWaitingForTurn?.(false);
		expect(session.state).toEqual({ kind: 'running', startedAt: 900, waitingForInput: false });
	});

	it('does not start another run while it waits', () => {
		const { session, request, listeners, starts } = setup();
		session.run(request);
		listeners().onWaitingForTurn?.(true);
		session.run(request);
		expect(starts()).toBe(1);
		expect(session.state).toEqual({ kind: 'waiting' });
	});

	it('can be stopped while it waits', async () => {
		const { session, request, listeners, calls } = setup();
		session.run(request);
		listeners().onWaitingForTurn?.(true);
		await session.stop();
		expect(calls.stops).toBe(1);
		expect(session.state).toEqual({ kind: 'stopped', durationMs: 0, variablesLost: true });
	});

	it('waits for input only when the block asks, never by guessing from the output', () => {
		const { session, request, listeners, timers } = setup();
		session.run(request);
		listeners().onOutput('stdout', 'name? ');
		expect(timers).toHaveLength(0);
		expect(session.state).toMatchObject({ waitingForInput: false });
		listeners().onInputRequested?.();
		expect(session.state).toMatchObject({ waitingForInput: true });
		session.sendInput('Ada');
		expect(session.state).toMatchObject({ waitingForInput: false });
		expect(timers).toHaveLength(0);
	});

	it('forgets a request for input once the input is ended', () => {
		const { session, request, listeners } = setup();
		session.run(request);
		session.endInput();
		listeners().onInputRequested?.();
		expect(session.state).toMatchObject({ waitingForInput: false });
	});

	it('interrupts the run and notes when the interrupt did not stop it', () => {
		const { session, request, listeners, calls } = setup();
		session.run(request);
		expect(session.canInterrupt).toBe(true);
		session.interrupt();
		expect(calls.interrupts).toBe(1);
		listeners().onInterruptIgnored?.();
		expect(session.state).toMatchObject({ kind: 'running', interruptIgnored: true });
	});

	it('cannot interrupt a block that waits, or a run that has no interrupt', () => {
		const { session, request, listeners, calls } = setup();
		session.run(request);
		listeners().onWaitingForTurn?.(true);
		session.interrupt();
		expect(session.canInterrupt).toBe(false);
		expect(calls.interrupts).toBe(0);
	});

	it('cannot interrupt a run that has no interrupt', () => {
		const { session, request, withInterrupt } = setup();
		withInterrupt.value = false;
		session.run(request);
		expect(session.canInterrupt).toBe(false);
	});

	it('keeps the run number of a run that ended', async () => {
		const { session, request, end } = setup();
		session.run(request);
		await end({ kind: 'exited', exitCode: 0, signal: null, durationMs: 420, runNumber: 3 });
		expect(session.state).toEqual({
			kind: 'finished',
			exitCode: 0,
			signal: null,
			durationMs: 420,
			runNumber: 3,
		});
	});

	it('fails with the run number when the run failed', async () => {
		const { session, request, end } = setup();
		session.run(request);
		await end({ kind: 'exited', exitCode: 1, signal: null, durationMs: 100, runNumber: 4 });
		expect(session.state).toMatchObject({ kind: 'failed', runNumber: 4 });
	});

	it('says the variables are lost when the session ended with the run', async () => {
		const { session, request, end } = setup();
		session.run(request);
		await end({ kind: 'stopped', durationMs: 50, variablesLost: true });
		expect(session.state).toEqual({ kind: 'stopped', durationMs: 50, variablesLost: true });
	});

	it('keeps a plain stop plain', async () => {
		const { session, request, end } = setup();
		session.run(request);
		await end({ kind: 'stopped', durationMs: 50 });
		expect(session.state).toEqual({ kind: 'stopped', durationMs: 50 });
	});

	it('stops a block that waits when it is let go', () => {
		const { session, request, listeners, calls } = setup();
		session.run(request);
		listeners().onWaitingForTurn?.(true);
		session.dispose();
		expect(calls.stops).toBe(1);
	});

	it('takes a wait for its turn that arrives while the run starts', () => {
		const { session, request, duringStart } = setup();
		duringStart.call = (given) => given.onWaitingForTurn?.(true);
		session.run(request);
		expect(session.state).toEqual({ kind: 'waiting' });
	});

	it('takes a request for input that arrives while the run starts', () => {
		const { session, request, duringStart } = setup();
		duringStart.call = (given) => given.onInputRequested?.();
		session.run(request);
		expect(session.state).toMatchObject({ kind: 'running', waitingForInput: true });
	});

	it('takes a note about an ignored interrupt that arrives while the run starts', () => {
		const { session, request, duringStart } = setup();
		duringStart.call = (given) => given.onInterruptIgnored?.();
		session.run(request);
		expect(session.state).toMatchObject({ kind: 'running', interruptIgnored: true });
	});

	it('keeps the output that arrives while the run starts', () => {
		const { session, request, duringStart } = setup();
		duringStart.call = (given) => given.onOutput('stdout', 'hi\n');
		session.run(request);
		expect(session.log.lines()).toEqual([{ stream: 'stdout', text: 'hi' }]);
	});

	it('does not clear a block that waits for its turn', () => {
		const { session, request, listeners } = setup();
		session.run(request);
		listeners().onWaitingForTurn?.(true);
		session.clear();
		expect(session.state).toEqual({ kind: 'waiting' });
	});

	it('does not restore saved output over a block that waits for its turn', () => {
		const { session, request, listeners } = setup();
		session.run(request);
		listeners().onWaitingForTurn?.(true);
		session.restore({ lines: [], exitCode: 0, durationMs: 5 });
		expect(session.state).toEqual({ kind: 'waiting' });
	});

	it('ignores the late news of a run that was stopped while it waited', async () => {
		const { session, request, listeners, setTime } = setup();
		session.run(request);
		const first = listeners();
		first.onWaitingForTurn?.(true);
		await session.stop();
		session.run(request);
		setTime(500);
		first.onWaitingForTurn?.(false);
		first.onInputRequested?.();
		first.onInterruptIgnored?.();
		expect(session.state).toEqual({ kind: 'running', startedAt: 0, waitingForInput: false });
	});

	it('shows what is missing when the session cannot start', async () => {
		const { session, request, end } = setup();
		session.run(request);
		await end({
			kind: 'failed-to-start',
			reason: 'requirements',
			program: 'java',
			message: 'Java was not found. Install a JDK.',
		});
		expect(session.state).toEqual({
			kind: 'failed-to-start',
			reason: 'requirements',
			program: 'java',
			message: 'Java was not found. Install a JDK.',
		});
	});
});
