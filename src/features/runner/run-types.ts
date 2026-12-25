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
}

export type RunResult =
	| { kind: 'exited'; exitCode: number | null; signal: string | null; durationMs: number }
	| { kind: 'stopped'; durationMs: number }
	| {
			kind: 'failed-to-start';
			reason: 'command-not-found' | 'invalid-command' | 'working-directory-missing' | 'other';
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
}
