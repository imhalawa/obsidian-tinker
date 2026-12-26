import type { Scheduler } from '../block-session';
import { splitCommand } from '../language-map';
import type { RunHandle, RunListeners, RunRequest, RunResult } from '../runner';
import {
	SessionStartError,
	type ManagedSession,
	type ManagerListener,
	type QueuedRun,
	type QueueState,
	type RunEvent,
	type RunOutcome,
	type SessionManager,
	type SessionNotice,
} from '../session';

export interface SessionRunnerOptions {
	/** Read when a block starts, so the manager can be made after the runner. */
	manager(): SessionManager;
	scheduler: Scheduler;
}

/** Names a block to the session: the note it is in and an id that is unique in that note. */
export interface SessionRunTarget {
	note: string;
	blockId: string;
}

export interface SessionRunner {
	/** Gives the manager's news to the blocks it concerns. Pass it to `createSessionManager`. */
	readonly listener: ManagerListener;
	/** Runs a block in the Java session of its note. Never throws: trouble becomes the result. */
	readonly start: (
		target: SessionRunTarget,
		request: RunRequest,
		listeners: RunListeners,
	) => RunHandle;
}

const language = 'java';

export const sessionDiedText = 'The Java session ended on its own. Variables were lost.';

type Phase = 'starting' | 'waiting' | 'running' | 'ended';

interface ActiveRun {
	readonly target: SessionRunTarget;
	readonly listeners: RunListeners;
	phase: Phase;
	/** Shows output that came from the session itself, apart from the events of the block. */
	late(stream: 'stdout' | 'stderr', text: string): void;
}

const keyOf = (note: string, blockId: string) => `${note}\u0000${blockId}`;

function programOf(command: string): string {
	try {
		return splitCommand(command)[0] ?? command;
	} catch {
		return command;
	}
}

/** The error kind the Java driver sends when a block ends because of an interrupt. */
const interruptedKind = 'Interrupted';

const traceStart = '    at (block ';

/**
 * What the driver sends for an interrupt: the word, then a place with no method name in front of it.
 * An exception class of the user named `Interrupted` has a method name in its trace.
 */
const isDriverInterrupt = (kind: string, text: string): boolean => {
	const [first, second] = text.split('\n');
	return (
		kind === interruptedKind && first === interruptedKind && !!second?.startsWith(traceStart)
	);
};

/** The driver's text is two lines (the word and the place), then an optional note. */
const noteAfterTrace = (text: string): string => text.split('\n').slice(2).join('\n');

const describeError = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Connects the blocks of a note to its session. It turns what the session sends into what a block
 * shows, and what the block does (stop, input) into calls on the session. No Obsidian, no process.
 */
export function createSessionRunner(options: SessionRunnerOptions): SessionRunner {
	const runs = new Map<string, ActiveRun>();
	/** Notes whose session died while no block ran. The next block says so. */
	const diedIdle = new Set<string>();
	const runsOf = (note: string) =>
		[...runs.values()].filter((run) => run.target.note === note && run.phase !== 'ended');

	const listener: ManagerListener = {
		onSessionEnded(note, endedLanguage, reason) {
			// A restart or a stop was meant, so the next block has nothing to be told.
			if (endedLanguage === language && reason !== 'died') diedIdle.delete(note);
		},
		onNotice(note: string, noticeLanguage, notice: SessionNotice) {
			if (noticeLanguage !== language) return;
			if (notice.type === 'interrupt-ignored') {
				for (const run of runs.values())
					if (run.target.note === note && run.phase === 'running')
						run.listeners.onInterruptIgnored?.();
			} else if (notice.type === 'late-output') {
				// Nothing is kept for a block that is not there, so memory does not grow.
				for (const run of runs.values())
					if (run.target.note === note && run.phase === 'running')
						run.late(notice.stream, notice.text);
			} else if (notice.type === 'session-died') {
				// A block that runs or waits learns it from its own result.
				if (runsOf(note).length === 0) diedIdle.add(note);
			}
		},
		onQueueStateChange(note, queueLanguage, blockId, state: QueueState) {
			if (queueLanguage !== language) return;
			const run = runs.get(keyOf(note, blockId));
			if (!run || run.phase === 'ended') return;
			if (state === 'waiting' && run.phase === 'starting') {
				run.phase = 'waiting';
				run.listeners.onWaitingForTurn?.(true);
			} else if (state === 'running') {
				const wasWaiting = run.phase === 'waiting';
				run.phase = 'running';
				if (wasWaiting) run.listeners.onWaitingForTurn?.(false);
			}
		},
	};

	function start(
		target: SessionRunTarget,
		request: RunRequest,
		listeners: RunListeners,
	): RunHandle {
		const { note, blockId } = target;
		const program = programOf(request.entry.command);
		const startedAt = options.scheduler.now();
		const elapsed = () => options.scheduler.now() - startedAt;
		const run: ActiveRun = {
			target,
			listeners,
			phase: 'starting',
			late: (stream, text) => print(stream, text, false),
		};
		runs.set(keyOf(note, blockId), run);
		let managed: ManagedSession | undefined;
		let stopRequested = false;
		let cancelledByUser = false;
		let sawError = false;
		let interrupted = false;
		let lineOpen = false;
		let resolveResult: (result: RunResult) => void = () => undefined;
		const result = new Promise<RunResult>((resolve) => (resolveResult = resolve));

		const finish = (outcome: RunResult) => {
			run.phase = 'ended';
			if (runs.get(keyOf(note, blockId)) === run) runs.delete(keyOf(note, blockId));
			resolveResult(outcome);
		};

		const print = (stream: 'stdout' | 'stderr', text: string, ownLine: boolean) => {
			if (text === '') return;
			if (ownLine && lineOpen) listeners.onOutput(stream, '\n');
			const closed = ownLine && !text.endsWith('\n') ? `${text}\n` : text;
			listeners.onOutput(stream, closed);
			lineOpen = !closed.endsWith('\n');
		};

		const onEvent = (event: RunEvent) => {
			if (event.type === 'out') print(event.stream, event.text, false);
			else if (event.type === 'need-input') listeners.onInputRequested?.();
			else if (event.type === 'value') {
				const text = event.bundle['text/plain'];
				if (typeof text === 'string') print('stdout', text, true);
			} else if (event.type === 'error') {
				sawError = true;
				if (isDriverInterrupt(event.kind, event.text)) {
					// An interrupt is not a failure. Only a note after the trace is worth showing.
					interrupted = true;
					print('stderr', noteAfterTrace(event.text), true);
				} else print('stderr', event.text, true);
			}
		};

		const failedToStart = (error: unknown): RunResult => {
			if (error instanceof SessionStartError) {
				if (error.reason === 'requirements')
					return {
						kind: 'failed-to-start',
						reason: 'requirements',
						program,
						message: error.message,
					};
				if (error.reason === 'command-not-found')
					return {
						kind: 'failed-to-start',
						reason: 'command-not-found',
						program,
						message: error.message,
					};
			}
			return {
				kind: 'failed-to-start',
				reason: 'other',
				program,
				message: describeError(error),
			};
		};

		const resultOf = (outcome: RunOutcome, wasQueued: boolean): RunResult => {
			switch (outcome.kind) {
				case 'done':
					if (interrupted && !outcome.ok)
						return {
							kind: 'interrupted',
							durationMs: outcome.ms ?? elapsed(),
							...(outcome.n === undefined ? {} : { runNumber: outcome.n }),
						};
					return {
						kind: 'exited',
						// A block in a session has no exit code. Null with no signal means it failed.
						exitCode: outcome.ok && !sawError ? 0 : null,
						signal: null,
						durationMs: outcome.ms ?? elapsed(),
						...(outcome.n === undefined ? {} : { runNumber: outcome.n }),
					};
				case 'cancelled':
					return cancelledByUser
						? { kind: 'stopped', durationMs: elapsed() }
						: { kind: 'stopped', durationMs: elapsed(), variablesLost: true };
				case 'session-ended':
					return { kind: 'stopped', durationMs: elapsed(), variablesLost: true };
				case 'rejected':
					if (outcome.reason === 'too-large')
						return failedToStart(new Error('This block is too large to run.'));
					if (outcome.reason === 'duplicate-id')
						return failedToStart(new Error('This block is already queued.'));
					if (outcome.reason === 'busy')
						return failedToStart(new Error('The session is busy. Try again.'));
					return wasQueued
						? { kind: 'stopped', durationMs: elapsed(), variablesLost: true }
						: failedToStart(new Error('The session ended. Run the block again.'));
			}
		};

		/** A refusal with no queue state before it means the session was already ending. */
		const refusedBeforeQueueing = (outcome: RunOutcome, queued: QueuedRun): boolean =>
			outcome.kind === 'rejected' &&
			(outcome.reason === 'ended' || outcome.reason === 'stopping') &&
			run.phase === 'starting' &&
			queued.state() === 'cancelled';

		if (diedIdle.delete(note)) print('stderr', sessionDiedText, true);

		const go = async () => {
			for (let attempt = 0; attempt < 2; attempt++) {
				try {
					managed = await options.manager().sessionFor(note, language);
				} catch (error) {
					return finish(failedToStart(error));
				}
				if (stopRequested) return;
				const queued = managed.queue.enqueue({ id: blockId, code: request.code, onEvent });
				const outcome = await queued.outcome;
				if (attempt === 0 && !stopRequested && refusedBeforeQueueing(outcome, queued)) {
					// The session that was ended is gone once its end has been seen.
					await managed.session.ended;
					continue;
				}
				return finish(resultOf(outcome, run.phase !== 'starting'));
			}
		};
		void go();

		return {
			workDirectory: '',
			result,
			reportsInputRequests: true,
			writeInput(text) {
				if (run.phase !== 'running') return;
				managed?.session.sendInput(text.endsWith('\n') ? text.slice(0, -1) : text);
			},
			closeInput() {
				if (run.phase === 'running') managed?.session.endInput();
			},
			interrupt() {
				if (run.phase === 'running') managed?.session.interrupt();
			},
			async stop() {
				if (run.phase === 'ended') return;
				if (run.phase === 'starting') {
					// The block has not reached the queue. It stops at once, and when the session
					// is up the block is dropped. A session that only this block waited for ends.
					stopRequested = true;
					finish({ kind: 'stopped', durationMs: elapsed() });
					options.manager().cancelStart(note, language);
				} else if (run.phase === 'waiting') {
					cancelledByUser = true;
					managed?.queue.cancelWaiting(blockId);
				} else {
					await options.manager().stopSession(note, language);
				}
				await result;
			},
		};
	}

	return { listener, start };
}
