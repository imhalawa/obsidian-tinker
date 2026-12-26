import type { LogLine } from '../output-log';

export type BlockState =
	| { kind: 'idle' }
	| { kind: 'running'; startedAt: number; waitingForInput: boolean }
	| { kind: 'finished'; exitCode: number | null; signal: string | null; durationMs: number }
	| { kind: 'failed'; exitCode: number | null; signal: string | null; durationMs: number }
	| { kind: 'stopped'; durationMs: number }
	| {
			kind: 'failed-to-start';
			reason: 'command-not-found' | 'invalid-command' | 'working-directory-missing' | 'other';
			program: string;
			message: string;
	  };

export type BlockEvent =
	| { kind: 'state'; state: BlockState }
	| { kind: 'output'; stream: 'stdout' | 'stderr'; text: string }
	| { kind: 'input'; text: string }
	| { kind: 'input-closed' }
	| { kind: 'cleared' };

export interface Scheduler {
	now(): number;
	setTimer(task: () => void, delayMilliseconds: number): unknown;
	clearTimer(handle: unknown): void;
}

export interface SavedRun {
	lines: LogLine[];
	exitCode: number | null;
	/** The signal that ended the program, when it was not a normal exit. */
	signal?: string | null;
	durationMs: number;
}
