import { describe, expect, it } from 'vitest';
import { describeState } from '../../../src/features/block-ui';
import type { BlockState } from '../../../src/features/block-session';

describe('describeState', () => {
	it.each<[string, BlockState, string]>([
		['idle', { kind: 'idle' }, 'Ready'],
		['running', { kind: 'running', startedAt: 0, waitingForInput: false }, 'Running'],
		[
			'waiting',
			{ kind: 'running', startedAt: 0, waitingForInput: true },
			'Running, waiting for input?',
		],
		[
			'finished',
			{ kind: 'finished', exitCode: 0, signal: null, durationMs: 420 },
			'Finished, exit 0, 0.4 s',
		],
		[
			'failed',
			{ kind: 'failed', exitCode: 1, signal: null, durationMs: 2500 },
			'Failed, exit 1, 2.5 s',
		],
		[
			'killed by a signal',
			{ kind: 'failed', exitCode: null, signal: 'SIGSEGV', durationMs: 100 },
			'Crashed, signal SIGSEGV, 0.1 s',
		],
		['stopped', { kind: 'stopped', durationMs: 5000 }, 'Stopped by you, 5.0 s'],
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
	])('describes %s', (_name, state, text) => {
		expect(describeState(state, false)).toBe(text);
	});

	it('says when the output is from older code', () => {
		const state: BlockState = { kind: 'finished', exitCode: 0, signal: null, durationMs: 100 };
		expect(describeState(state, true)).toBe(
			'Output is from older code. Finished, exit 0, 0.1 s',
		);
	});
});
