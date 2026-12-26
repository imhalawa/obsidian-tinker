import { describe, expect, it } from 'vitest';
import { describeState } from '../../../src/features/block-ui';
import type { BlockState } from '../../../src/features/block-session';

describe('describeState', () => {
	it.each<[string, BlockState, string]>([
		['idle', { kind: 'idle' }, ''],
		['running', { kind: 'running', startedAt: 0, waitingForInput: false }, 'Running'],
		['waiting', { kind: 'running', startedAt: 0, waitingForInput: true }, 'Waiting for input'],
		['finished', { kind: 'finished', exitCode: 0, signal: null, durationMs: 420 }, '0.4 s'],
		[
			'failed',
			{ kind: 'failed', exitCode: 1, signal: null, durationMs: 2500 },
			'Failed · exit 1 · 2.5 s',
		],
		[
			'killed by a signal',
			{ kind: 'failed', exitCode: null, signal: 'SIGSEGV', durationMs: 100 },
			'Crashed (SIGSEGV) · 0.1 s',
		],
		[
			'failed in a session, which has no exit code',
			{ kind: 'failed', exitCode: null, signal: null, durationMs: 2500 },
			'Failed · 2.5 s',
		],
		['stopped', { kind: 'stopped', durationMs: 5000 }, 'Stopped · 5.0 s'],
		['interrupted', { kind: 'interrupted', durationMs: 3200 }, 'Interrupted · 3.2 s'],
		[
			'missing command',
			{ kind: 'failed-to-start', reason: 'command-not-found', program: 'java', message: 'm' },
			'"java" was not found. Check the command in Settings, Tinker.',
		],
		[
			'invalid command',
			{
				kind: 'failed-to-start',
				reason: 'invalid-command',
				program: 'x',
				message: 'The command is empty',
			},
			'The command is empty. Fix it in Settings, Tinker.',
		],
		[
			'other start failure',
			{
				kind: 'failed-to-start',
				reason: 'other',
				program: 'x',
				message: 'EACCES: permission denied',
			},
			'Could not start "x": EACCES: permission denied',
		],
		['waiting for the block before it', { kind: 'waiting' }, 'Waiting for the block before it'],
		[
			'a run of a session that finished',
			{ kind: 'finished', exitCode: 0, signal: null, durationMs: 420, runNumber: 3 },
			'0.4 s',
		],
		[
			'a run of a session that failed',
			{ kind: 'failed', exitCode: 1, signal: null, durationMs: 2500, runNumber: 4 },
			'Failed · exit 1 · 2.5 s',
		],
		[
			'a session that was stopped',
			{ kind: 'stopped', durationMs: 5000, variablesLost: true },
			'Session ended. Variables are lost.',
		],
		[
			'a run that ignored the interrupt',
			{ kind: 'running', startedAt: 0, waitingForInput: false, interruptIgnored: true },
			'Running · It did not stop. Press Stop to end the session.',
		],
		[
			'a program that cannot run',
			{
				kind: 'failed-to-start',
				reason: 'requirements',
				program: 'java',
				message: 'Java was not found. Install a JDK.',
			},
			'Java was not found. Install a JDK.',
		],
	])('describes %s', (_name, state, text) => {
		expect(describeState(state, false)).toBe(text);
	});

	it('says when the output is from older code', () => {
		const state: BlockState = { kind: 'finished', exitCode: 0, signal: null, durationMs: 100 };
		expect(describeState(state, true)).toBe('Output is from older code. 0.1 s');
	});
});
