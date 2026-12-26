import type { LogLine } from '../output-log';

export type BlockState =
	| { kind: 'idle' }
	/** In a session, queued behind the block that runs now. */
	| { kind: 'waiting' }
	| {
			kind: 'running';
			startedAt: number;
			waitingForInput: boolean;
			/** The program kept running after an interrupt. Only Stop ends it. */
			interruptIgnored?: boolean;
	  }
	| {
			kind: 'finished';
			exitCode: number | null;
			signal: string | null;
			durationMs: number;
			/** The count of runs in the session, for blocks that run in one. */
			runNumber?: number;
	  }
	| {
			kind: 'failed';
			exitCode: number | null;
			signal: string | null;
			durationMs: number;
			runNumber?: number;
	  }
	| {
			kind: 'stopped';
			durationMs: number;
			/** The session ended with this block, so its variables are gone. */
			variablesLost?: boolean;
	  }
	/** A block in a session was stopped with an interrupt. Nothing failed and the variables are kept. */
	| { kind: 'interrupted'; durationMs: number; runNumber?: number }
	| {
			kind: 'failed-to-start';
			/** `requirements`: the message says what to install. It is shown as it is. */
			reason:
				| 'command-not-found'
				| 'invalid-command'
				| 'working-directory-missing'
				| 'requirements'
				| 'other';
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
	/** How a run of a session ended, when there is no exit code to say it. */
	outcome?: 'failed' | 'interrupted';
	durationMs: number;
}
