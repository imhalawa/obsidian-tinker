import type { FromDriverMessage, RejectReason } from './message-types';

/** What a block shows while it runs. The `done` message is the outcome, not an event. */
export type RunEvent = Exclude<FromDriverMessage, { type: 'ready' | 'done' }>;

export type RunOutcome =
	| { readonly kind: 'done'; readonly ok: boolean; readonly n?: number; readonly ms?: number }
	/** The session ended while the block ran. */
	| { readonly kind: 'session-ended'; readonly cause: 'died' | 'stopped' }
	| {
			readonly kind: 'rejected';
			readonly reason: 'busy' | 'ended' | 'too-large' | 'stopping' | 'duplicate-id';
	  }
	/** The block waited in the queue and was taken out before it ran. */
	| { readonly kind: 'cancelled' };

/** Something the session wants the user interface to know about, apart from one block's events. */
export type SessionNotice =
	/** The driver did not end the block 3 seconds after an interrupt. The interface can offer Stop. */
	| { readonly type: 'interrupt-ignored' }
	| {
			readonly type: 'bad-line';
			readonly reason: RejectReason | 'unexpected';
			/** Bad lines so far in this session. */
			readonly count: number;
	  }
	/** Output that came when no block was running, such as from a thread that outlived its block. */
	| { readonly type: 'late-output'; readonly stream: 'stdout' | 'stderr'; readonly text: string }
	/** The interface threw while the session passed it an event or a notice. The session went on. */
	| { readonly type: 'consumer-error'; readonly message: string }
	| {
			readonly type: 'session-died';
			readonly cause: 'exited' | 'too-many-bad-lines';
			readonly message: string;
			/** The last lines the driver printed on its error stream. */
			readonly stderrLines: readonly string[];
	  };

export interface SessionListener {
	onNotice(notice: SessionNotice): void;
}

export type StartFailure =
	| 'command-not-found'
	| 'driver-crashed'
	| 'timeout'
	/** Java or Python is missing or too old. The message says what to install. */
	| 'requirements'
	/** The language has no driver, or is not in the language map. */
	| 'unsupported'
	| 'other';

/** The session could not start. The message says what to do. */
export class SessionStartError extends Error {
	constructor(
		readonly reason: StartFailure,
		message: string,
		/** The last lines the driver printed on its error stream, when it ran at all. */
		readonly stderrLines: readonly string[] = [],
	) {
		super(message);
		this.name = 'SessionStartError';
	}
}

/** One running driver. Blocks run one at a time: the queue decides which. */
export interface DriverSession {
	/** The process id of the driver, for tests and for the status list. */
	readonly pid: number | undefined;
	readonly state: 'idle' | 'running' | 'ended';
	/** Runs a block. `onEvent` hears what it prints and shows. Resolves when the block ends. */
	run(id: string, code: string, onEvent: (event: RunEvent) => void): Promise<RunOutcome>;
	/** Answers a `need-input` with one line, without its line break. */
	sendInput(text: string): void;
	endInput(): void;
	/** Asks the running block to stop, keeping the variables. See the notice `interrupt-ignored`. */
	interrupt(): void;
	/** Kills the driver and everything it started. The variables are gone. */
	stop(): Promise<void>;
	/** Resolves when the driver is gone and its files are removed. */
	readonly ended: Promise<void>;
}
