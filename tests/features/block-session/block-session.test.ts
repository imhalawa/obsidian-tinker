import { describe, expect, it } from 'vitest';
import { BlockSession, type Scheduler } from '../../../src/features/block-session';
import type { RunHandle, RunListeners, RunRequest, RunResult } from '../../../src/features/runner';

class FakeClock implements Scheduler {
	time = 0;
	private tasks: { id: number; at: number; task: () => void }[] = [];
	private next = 1;
	now = () => this.time;
	setTimer = (task: () => void, delay: number) => {
		const id = this.next++;
		this.tasks.push({ id, at: this.time + delay, task });
		return id;
	};
	clearTimer = (id: unknown) => {
		this.tasks = this.tasks.filter((entry) => entry.id !== id);
	};
	advance(milliseconds: number) {
		this.time += milliseconds;
		for (const entry of this.tasks.filter((candidate) => candidate.at <= this.time)) {
			this.tasks = this.tasks.filter((candidate) => candidate.id !== entry.id);
			entry.task();
		}
	}
}

function setup() {
	const clock = new FakeClock();
	let listeners: RunListeners = { onOutput: () => undefined };
	let finish: (result: RunResult) => void = () => undefined;
	const inputs: string[] = [];
	const calls = { stop: 0, closeInput: 0, starts: 0 };
	const request: RunRequest = {
		entry: { key: 'java', command: 'java {file}', extension: 'java' },
		code: 'x',
		workingDirectory: '/w',
		tempRoot: '/t',
	};
	const session = new BlockSession({
		start: (_request, given) => {
			calls.starts++;
			listeners = given;
			const handle: RunHandle = {
				workDirectory: '/t/x',
				result: new Promise((resolve) => (finish = resolve)),
				writeInput: (text) => inputs.push(text),
				closeInput: () => calls.closeInput++,
				stop: () => {
					calls.stop++;
					finish({ kind: 'stopped', durationMs: clock.time });
					return Promise.resolve();
				},
			};
			return handle;
		},
		scheduler: clock,
		waitingAfterMilliseconds: 400,
		maxLines: 100,
	});
	const states: string[] = [];
	session.subscribe((event) => {
		if (event.kind === 'state') states.push(event.state.kind);
	});
	return {
		request,
		session,
		clock,
		inputs,
		calls,
		states,
		print: (text: string, stream: 'stdout' | 'stderr' = 'stdout') =>
			listeners.onOutput(stream, text),
		end: async (result: RunResult) => {
			finish(result);
			await session.settled();
		},
	};
}

describe('BlockSession', () => {
	it('starts idle', () => {
		expect(setup().session.state).toEqual({ kind: 'idle' });
	});

	it('is running after run is called', () => {
		const { session, request } = setup();
		session.run(request);
		expect(session.state).toMatchObject({ kind: 'running', waitingForInput: false });
	});

	it('records output in the log', () => {
		const { session, request, print } = setup();
		session.run(request);
		print('hello\n');
		expect(session.log.lines()).toEqual([{ stream: 'stdout', text: 'hello' }]);
	});

	it('tells listeners about each output chunk', () => {
		const { session, request, print } = setup();
		const seen: string[] = [];
		session.subscribe((event) => {
			if (event.kind === 'output') seen.push(`${event.stream}:${event.text}`);
		});
		session.run(request);
		print('a');
		print('b', 'stderr');
		expect(seen).toEqual(['stdout:a', 'stderr:b']);
	});

	it('is waiting for input when a prompt without a newline stays quiet', () => {
		const { session, request, print, clock } = setup();
		session.run(request);
		print('name? ');
		clock.advance(399);
		expect(session.state).toMatchObject({ waitingForInput: false });
		clock.advance(1);
		expect(session.state).toMatchObject({ waitingForInput: true });
	});

	it('is not waiting when the last output ended with a newline', () => {
		const { session, request, print, clock } = setup();
		session.run(request);
		print('working\n');
		clock.advance(2000);
		expect(session.state).toMatchObject({ waitingForInput: false });
	});

	it('stops waiting as soon as new output arrives', () => {
		const { session, request, print, clock } = setup();
		session.run(request);
		print('name? ');
		clock.advance(500);
		print('more\n');
		expect(session.state).toMatchObject({ waitingForInput: false });
	});

	it('tells every listener when the input is ended', () => {
		const { session, request } = setup();
		const kinds: string[] = [];
		session.subscribe((event) => kinds.push(event.kind));
		session.run(request);
		session.endInput();
		expect(kinds).toContain('input-closed');
	});

	it('accepts input only while running and until the input is ended', async () => {
		const { session, request } = setup();
		expect(session.inputOpen).toBe(false);
		session.run(request);
		expect(session.inputOpen).toBe(true);
		session.endInput();
		expect(session.inputOpen).toBe(false);
		await session.stop();
		await session.settled();
		expect(session.inputOpen).toBe(false);
		session.run(request);
		expect(session.inputOpen).toBe(true);
	});

	it('stops waiting when the user sends input, and logs the input', () => {
		const { session, request, print, clock, inputs } = setup();
		session.run(request);
		print('name? ');
		clock.advance(500);
		session.sendInput('Mo');
		expect(inputs).toEqual(['Mo\n']);
		expect(session.state).toMatchObject({ waitingForInput: false });
		expect(session.log.lines().map((line) => line.stream)).toEqual(['stdout', 'input']);
	});

	it('tells listeners about typed input so they can echo it', () => {
		const { session, request } = setup();
		const seen: string[] = [];
		session.subscribe((event) => {
			if (event.kind === 'input') seen.push(event.text);
		});
		session.run(request);
		session.sendInput('Mo');
		expect(seen).toEqual(['Mo']);
	});

	it('echoes typed input clipped like the log, but sends all of it', () => {
		const { session, request, inputs } = setup();
		const seen: string[] = [];
		session.subscribe((event) => {
			if (event.kind === 'input') seen.push(event.text);
		});
		session.run(request);
		const long = 'x'.repeat(30_000);
		session.sendInput(long);
		expect(inputs).toEqual([`${long}\n`]);
		expect(seen).toEqual([session.log.lines()[0]?.text]);
		expect(seen[0]?.length).toBeLessThan(long.length);
	});

	it('ignores input when nothing runs', () => {
		const { session, inputs } = setup();
		session.sendInput('x');
		session.endInput();
		expect(inputs).toEqual([]);
	});

	it('closes the input of a running program', () => {
		const { session, request, calls } = setup();
		session.run(request);
		session.endInput();
		expect(calls.closeInput).toBe(1);
	});

	it('finishes with the exit code and duration', async () => {
		const { session, request, end } = setup();
		session.run(request);
		await end({ kind: 'exited', exitCode: 0, signal: null, durationMs: 12 });
		expect(session.state).toEqual({
			kind: 'finished',
			exitCode: 0,
			signal: null,
			durationMs: 12,
		});
	});

	it('marks a nonzero exit as failed', async () => {
		const { session, request, end } = setup();
		session.run(request);
		await end({ kind: 'exited', exitCode: 2, signal: null, durationMs: 5 });
		expect(session.state).toEqual({ kind: 'failed', exitCode: 2, signal: null, durationMs: 5 });
	});

	it('marks a program killed by a signal as failed', async () => {
		const { session, request, end } = setup();
		session.run(request);
		await end({ kind: 'exited', exitCode: null, signal: 'SIGSEGV', durationMs: 5 });
		expect(session.state).toMatchObject({ kind: 'failed', signal: 'SIGSEGV' });
	});

	it('stops a running program and reports it as stopped', async () => {
		const { session, request, calls } = setup();
		session.run(request);
		await session.stop();
		await session.settled();
		expect(calls.stop).toBe(1);
		expect(session.state.kind).toBe('stopped');
	});

	it('shows an interrupted run as interrupted, not as stopped or failed', async () => {
		const { session, request, end } = setup();
		session.run(request);
		await end({ kind: 'interrupted', durationMs: 4, runNumber: 3 });
		expect(session.state).toEqual({ kind: 'interrupted', durationMs: 4, runNumber: 3 });
	});

	it('does nothing when stop is pressed while idle', async () => {
		const { session, calls } = setup();
		await session.stop();
		expect(calls.stop).toBe(0);
		expect(session.state.kind).toBe('idle');
	});

	it('reports a command that could not start', async () => {
		const { session, request, end } = setup();
		session.run(request);
		await end({
			kind: 'failed-to-start',
			reason: 'command-not-found',
			program: 'java',
			message: 'The command "java" was not found.',
		});
		expect(session.state).toEqual({
			kind: 'failed-to-start',
			reason: 'command-not-found',
			program: 'java',
			message: 'The command "java" was not found.',
		});
	});

	it('ignores a second run while one is running', () => {
		const { session, request, calls } = setup();
		session.run(request);
		session.run(request);
		expect(calls.starts).toBe(1);
	});

	it('clears old output when it runs again', async () => {
		const { session, request, print, end } = setup();
		session.run(request);
		print('old\n');
		await end({ kind: 'exited', exitCode: 0, signal: null, durationMs: 1 });
		session.run(request);
		expect(session.log.lines()).toEqual([]);
	});

	it('clears output and returns to idle', async () => {
		const { session, request, print, end } = setup();
		session.run(request);
		print('x\n');
		await end({ kind: 'exited', exitCode: 0, signal: null, durationMs: 1 });
		session.clear();
		expect(session.log.lines()).toEqual([]);
		expect(session.state.kind).toBe('idle');
	});

	it('does not clear while running', () => {
		const { session, request, print } = setup();
		session.run(request);
		print('x\n');
		session.clear();
		expect(session.log.lines()).toHaveLength(1);
	});

	it('stops the program when disposed', () => {
		const { session, request, calls } = setup();
		session.run(request);
		session.dispose();
		expect(calls.stop).toBe(1);
	});

	it('reports each state change in order', async () => {
		const { session, request, states, end } = setup();
		session.run(request);
		await end({ kind: 'exited', exitCode: 0, signal: null, durationMs: 1 });
		expect(states).toEqual(['running', 'finished']);
	});

	it('can be restored from saved output as an idle block with old output', () => {
		const { session } = setup();
		session.restore({ lines: [{ stream: 'stdout', text: 'old' }], exitCode: 0, durationMs: 3 });
		expect(session.state).toEqual({
			kind: 'finished',
			exitCode: 0,
			signal: null,
			durationMs: 3,
		});
		expect(session.log.lines()).toEqual([{ stream: 'stdout', text: 'old' }]);
	});

	it.each([
		['a failed run', 2, { kind: 'failed', exitCode: 2, signal: null, durationMs: 3 }],
		['a stopped run', null, { kind: 'stopped', durationMs: 3 }],
	])('restores %s with its kind', (_name, exitCode, expected) => {
		const { session } = setup();
		session.restore({ lines: [], exitCode, durationMs: 3 });
		expect(session.state).toEqual(expected);
	});

	it.each([
		[
			'a failed session run',
			'failed' as const,
			{ kind: 'failed', exitCode: null, signal: null, durationMs: 3 },
		],
		['an interrupted run', 'interrupted' as const, { kind: 'interrupted', durationMs: 3 }],
	])('restores %s by its saved outcome', (_name, outcome, expected) => {
		const { session } = setup();
		session.restore({ lines: [], exitCode: null, outcome, durationMs: 3 });
		expect(session.state).toEqual(expected);
	});

	it('does not restore over a running program', () => {
		const { session, request } = setup();
		session.run(request);
		session.restore({ lines: [], exitCode: 0, durationMs: 3 });
		expect(session.state.kind).toBe('running');
	});

	it('replays input lines in order when restored', () => {
		const { session } = setup();
		const kinds: string[] = [];
		session.subscribe((event) => kinds.push(event.kind));
		session.restore({
			lines: [
				{ stream: 'stdout', text: 'a' },
				{ stream: 'input', text: 'x' },
				{ stream: 'stderr', text: 'b' },
			],
			exitCode: 0,
			durationMs: 5,
		});
		expect(kinds).toEqual(['cleared', 'output', 'input', 'output', 'state']);
	});

	it('restores a run that a signal ended as failed, not stopped', () => {
		const { session } = setup();
		session.restore({ lines: [], exitCode: null, signal: 'SIGSEGV', durationMs: 5 });
		expect(session.state).toMatchObject({ kind: 'failed', signal: 'SIGSEGV' });
	});

	it('is not waiting for input when the last output ended with a newline', () => {
		const { session, request, clock, print } = setup();
		session.run(request);
		print('error ', 'stderr');
		print('done\n');
		clock.advance(400);
		expect(session.state).toMatchObject({ kind: 'running', waitingForInput: false });
	});

	it('is not waiting once input is closed, and ignores later input', () => {
		const { session, request, clock, print, inputs } = setup();
		session.run(request);
		print('name? ');
		clock.advance(400);
		expect(session.state).toMatchObject({ waitingForInput: true });
		session.endInput();
		expect(session.state).toMatchObject({ waitingForInput: false });
		session.sendInput('late');
		expect(inputs).toEqual([]);
	});

	it('keeps the old output and reports a failed start when starting throws', () => {
		const clock = new FakeClock();
		const session = new BlockSession({
			start: () => {
				throw new Error('no process');
			},
			scheduler: clock,
			waitingAfterMilliseconds: 400,
			maxLines: 10,
		});
		session.restore({ lines: [{ stream: 'stdout', text: 'old' }], exitCode: 0, durationMs: 1 });
		session.run({
			entry: { key: 'x', command: 'x {file}', extension: 'x' },
			code: '',
			workingDirectory: '/w',
			tempRoot: '/t',
		});
		expect(session.state).toMatchObject({ kind: 'failed-to-start', reason: 'other' });
		expect(session.log.lines().map((line) => line.text)).toEqual(['old']);
	});

	it('reports a failed start when the result promise rejects', async () => {
		const clock = new FakeClock();
		const session = new BlockSession({
			start: () => ({
				workDirectory: '/t',
				result: Promise.reject(new Error('broken')),
				writeInput: () => undefined,
				closeInput: () => undefined,
				stop: () => Promise.resolve(),
			}),
			scheduler: clock,
			waitingAfterMilliseconds: 400,
			maxLines: 10,
		});
		session.run({
			entry: { key: 'x', command: 'x {file}', extension: 'x' },
			code: '',
			workingDirectory: '/w',
			tempRoot: '/t',
		});
		await session.settled();
		expect(session.state).toMatchObject({ kind: 'failed-to-start', message: 'broken' });
	});

	it('ignores output that arrives after it was disposed', () => {
		const { session, request, print } = setup();
		session.run(request);
		session.dispose();
		print('late\n');
		expect(session.log.lines()).toEqual([]);
	});

	it('does not start a program after it was disposed', () => {
		const { session, request, calls } = setup();
		session.dispose();
		session.run(request);
		expect(calls.starts).toBe(0);
		expect(session.state.kind).toBe('idle');
	});

	it('does not show waiting for input when output arrives after input was closed', () => {
		const { session, request, clock, print } = setup();
		session.run(request);
		session.endInput();
		print('more ');
		clock.advance(400);
		expect(session.state).toMatchObject({ kind: 'running', waitingForInput: false });
	});
});
