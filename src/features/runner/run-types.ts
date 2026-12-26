import type { LanguageEntry } from '../language-map';

export interface RunRequest {
	entry: LanguageEntry;
	code: string;
	/** Folder the program runs in. */
	workingDirectory: string;
	/** Folder that holds the temporary run folder. */
	tempRoot: string;
}

export interface RunListeners {
	onOutput(stream: 'stdout' | 'stderr', text: string): void;
	/** Runs in a session only: the block waits for the block before it (true), or its turn came (false). */
	onWaitingForTurn?(waiting: boolean): void;
	/** Runs in a session only: the block asks for a line of input. */
	onInputRequested?(): void;
	/** Runs in a session only: the block did not stop after an interrupt. */
	onInterruptIgnored?(): void;
}

export type RunResult =
	| {
			kind: 'exited';
			exitCode: number | null;
			signal: string | null;
			durationMs: number;
			/** The count of runs in the session, for runs that were in one. */
			runNumber?: number;
	  }
	| {
			kind: 'stopped';
			durationMs: number;
			/** The session ended with the run, so its variables are gone. */
			variablesLost?: boolean;
	  }
	/** A block in a session ended because of an interrupt. The session and its variables are kept. */
	| { kind: 'interrupted'; durationMs: number; runNumber?: number }
	| {
			kind: 'failed-to-start';
			reason:
				| 'command-not-found'
				| 'invalid-command'
				| 'working-directory-missing'
				/** A session needs something that is missing. The message says what to install. */
				| 'requirements'
				| 'other';
			message: string;
			program: string;
	  };

export interface RunHandle {
	/** Temporary folder that holds the run file. It is removed when the run ends. */
	readonly workDirectory: string;
	readonly result: Promise<RunResult>;
	writeInput(text: string): void;
	closeInput(): void;
	stop(): Promise<void>;
	/** Runs in a session only: asks the block to stop and keeps the variables. */
	interrupt?(): void;
	/** True when the handle says itself that the block waits for input, so no guess from the output is needed. */
	readonly reportsInputRequests?: boolean;
}
