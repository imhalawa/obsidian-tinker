import type { Scheduler } from '../block-session';
import type { Invocation } from '../language-map';
import { launchProgram, type ProgramHandle, type RunResult } from '../runner';
import { createDriverReader, type DriverReader } from './driver-reader';
import { encodeMessage } from './encode-message';
import { MAX_MESSAGE_LENGTH } from './message-types';
import type { FromDriverMessage, RejectReason, ToDriverMessage } from './message-types';
import { createNodeScheduler } from './node-scheduler';
import {
	SessionStartError,
	type DriverSession,
	type RunEvent,
	type RunOutcome,
	type SessionListener,
	type SessionNotice,
	type StartFailure,
} from './session-types';
import { createStderrTail, type StderrTail } from './stderr-tail';

export interface DriverSessionOptions {
	invocation: Invocation;
	workingDirectory: string;
	env?: Record<string, string>;
	/** Names the driver in messages for the user, such as `Python`. */
	label: string;
	listener: SessionListener;
	scheduler?: Scheduler;
	/** How long the driver may take to say `ready`. */
	readyTimeoutMilliseconds?: number;
	/** Aborting while the driver starts kills it, and the start fails as stopped. */
	signal?: AbortSignal;
	/** How long a block may take to end after an interrupt before the interface is told. */
	interruptGraceMilliseconds?: number;
	/** The session is stopped when this many lines from the driver were bad. */
	maxBadLines?: number;
	/** Runs once, when the process is gone, whether it started or not. */
	onEnded?: () => Promise<void>;
}

const defaultReadyTimeoutMilliseconds = 60_000;
const defaultInterruptGraceMilliseconds = 3000;
const defaultMaxBadLines = 50;
const stderrLimitCharacters = 16 * 1024;
const stderrLinesToReport = 20;

interface CurrentRun {
	readonly id: string;
	readonly onEvent: (event: RunEvent) => void;
	readonly finish: (outcome: RunOutcome) => void;
}

type State = 'starting' | 'idle' | 'running' | 'ended';

class DriverProcess implements DriverSession {
	readonly ready: Promise<void>;
	readonly ended: Promise<void>;
	readonly pid: number | undefined;
	private phase: State = 'starting';
	private current: CurrentRun | undefined;
	private readonly handle: ProgramHandle;
	private readonly reader: DriverReader;
	private readonly stderr: StderrTail = createStderrTail(stderrLimitCharacters);
	private readonly scheduler: Scheduler;
	private stopped = false;
	private violation = false;
	private startTimedOut = false;
	private badLines = 0;
	private readyTimer: unknown;
	private interruptTimer: unknown;
	private resolveReady: () => void = () => undefined;
	private rejectReady: (error: SessionStartError) => void = () => undefined;

	constructor(private readonly options: DriverSessionOptions) {
		this.scheduler = options.scheduler ?? createNodeScheduler();
		this.ready = new Promise((resolve, reject) => {
			this.resolveReady = resolve;
			this.rejectReady = reject;
		});
		this.reader = createDriverReader({
			onMessage: (message) => this.receive(message),
			onBadLine: (reason) => this.noteBadLine(reason),
		});
		this.handle = launchProgram({
			invocation: options.invocation,
			workingDirectory: options.workingDirectory,
			env: options.env,
			listeners: {
				onOutput: (stream, text) => {
					if (stream === 'stdout') this.reader.push(text);
					else this.stderr.push(text);
				},
			},
		});
		this.pid = this.handle.pid;
		const abortStart = () => {
			if (this.phase === 'starting') void this.handle.stop();
		};
		options.signal?.addEventListener('abort', abortStart, { once: true });
		if (options.signal?.aborted) abortStart();
		this.readyTimer = this.scheduler.setTimer(() => {
			this.startTimedOut = true;
			void this.handle.stop();
		}, options.readyTimeoutMilliseconds ?? defaultReadyTimeoutMilliseconds);
		this.ended = this.handle.result.then((result) => this.handleExit(result));
	}

	get state(): 'idle' | 'running' | 'ended' {
		return this.phase === 'starting' ? 'idle' : this.phase;
	}

	run(id: string, code: string, onEvent: (event: RunEvent) => void): Promise<RunOutcome> {
		if (this.phase === 'ended') return Promise.resolve({ kind: 'rejected', reason: 'ended' });
		if (this.phase !== 'idle') return Promise.resolve({ kind: 'rejected', reason: 'busy' });
		if (code.length > MAX_MESSAGE_LENGTH)
			return Promise.resolve({ kind: 'rejected', reason: 'too-large' });
		return new Promise((resolve) => {
			this.phase = 'running';
			this.current = { id, onEvent, finish: resolve };
			this.write({ type: 'run', id, code });
		});
	}

	sendInput(text: string): void {
		if (this.phase === 'running') this.write({ type: 'input', text });
	}

	endInput(): void {
		if (this.phase === 'running') this.write({ type: 'end-input' });
	}

	interrupt(): void {
		const run = this.current;
		if (this.phase !== 'running' || run === undefined) return;
		this.write({ type: 'interrupt' });
		if (this.interruptTimer !== undefined) return;
		this.interruptTimer = this.scheduler.setTimer(() => {
			this.interruptTimer = undefined;
			if (this.current === run) this.notify({ type: 'interrupt-ignored' });
		}, this.options.interruptGraceMilliseconds ?? defaultInterruptGraceMilliseconds);
	}

	async stop(): Promise<void> {
		if (this.phase !== 'ended') await this.handle.stop();
		await this.ended;
	}

	private write(message: ToDriverMessage): void {
		this.handle.writeInput(encodeMessage(message));
	}

	private receive(message: FromDriverMessage): void {
		if (message.type === 'ready') {
			if (this.phase !== 'starting') return this.noteBadLine('unexpected');
			this.scheduler.clearTimer(this.readyTimer);
			this.phase = 'idle';
			return this.resolveReady();
		}
		const run = this.current;
		if (this.phase === 'idle' && message.type === 'out') {
			this.notify({
				type: 'late-output',
				stream: message.stream,
				text: message.text,
			});
			return;
		}
		if (this.phase !== 'running' || run === undefined) return this.noteBadLine('unexpected');
		if (message.type !== 'done') return this.deliver(run, message);
		// Both drivers always send the id. Without it nobody can tell which block ended.
		if (message.id !== run.id) return this.noteBadLine('unexpected');
		this.endRun({ kind: 'done', ok: message.ok, n: message.n, ms: message.ms });
	}

	/** Passes an event on. A consumer that throws must not lose the events after it. */
	private deliver(run: CurrentRun, event: RunEvent): void {
		try {
			run.onEvent(event);
		} catch (error) {
			this.notify({ type: 'consumer-error', message: describeError(error) });
		}
	}

	private notify(notice: SessionNotice): void {
		try {
			this.options.listener.onNotice(notice);
		} catch (error) {
			// Nobody is left to tell, unless this was not already a report about the consumer.
			if (notice.type === 'consumer-error') return;
			this.notify({ type: 'consumer-error', message: describeError(error) });
		}
	}

	private endRun(outcome: RunOutcome): void {
		const run = this.current;
		this.current = undefined;
		this.scheduler.clearTimer(this.interruptTimer);
		this.interruptTimer = undefined;
		if (this.phase === 'running') this.phase = 'idle';
		run?.finish(outcome);
	}

	private noteBadLine(reason: RejectReason | 'unexpected'): void {
		// Once the session is being stopped, the rest of a flood is not worth a notice each.
		if (this.phase === 'ended' || this.violation) return;
		this.badLines += 1;
		this.notify({ type: 'bad-line', reason, count: this.badLines });
		if (this.badLines >= (this.options.maxBadLines ?? defaultMaxBadLines)) {
			this.violation = true;
			void this.handle.stop();
		}
	}

	private async handleExit(result: RunResult): Promise<void> {
		this.reader.end();
		// Only a kill that really happened is a stop. A crash that Stop met too late stays a crash.
		this.stopped = result.kind === 'stopped' && !this.violation && !this.startTimedOut;
		this.scheduler.clearTimer(this.readyTimer);
		const wasStarting = this.phase === 'starting';
		this.phase = 'ended';
		const stderrLines = this.stderr.lines(stderrLinesToReport);
		try {
			await this.options.onEnded?.();
		} catch (error) {
			this.notify({ type: 'consumer-error', message: describeError(error) });
		}
		if (wasStarting) this.rejectReady(this.startError(result, stderrLines));
		else this.endRunAfterExit(stderrLines);
	}

	private endRunAfterExit(stderrLines: readonly string[]): void {
		const died = !this.stopped;
		if (died) {
			const message = this.violation
				? `The ${this.options.label} session was stopped: its driver sent too many lines Tinker could not read.`
				: `The ${this.options.label} session ended unexpectedly.`;
			const detail =
				stderrLines.length > 0 ? `${message}\n${stderrLines.join('\n')}` : message;
			this.notify({
				type: 'session-died',
				cause: this.violation ? 'too-many-bad-lines' : 'exited',
				message: detail,
				stderrLines,
			});
			if (this.current)
				this.deliver(this.current, { type: 'error', kind: 'session-died', text: detail });
		}
		this.endRun({ kind: 'session-ended', cause: died ? 'died' : 'stopped' });
	}

	private readySeconds(): number {
		return (this.options.readyTimeoutMilliseconds ?? defaultReadyTimeoutMilliseconds) / 1000;
	}

	private startError(result: RunResult, stderrLines: readonly string[]): SessionStartError {
		const { label } = this.options;
		const tail = stderrLines.length > 0 ? `\n${stderrLines.join('\n')}` : '';
		if (result.kind === 'failed-to-start') {
			const reason: StartFailure =
				result.reason === 'command-not-found' ? 'command-not-found' : 'other';
			return new SessionStartError(reason, result.message);
		}
		if (this.startTimedOut)
			return new SessionStartError(
				'timeout',
				`The ${label} session did not become ready within ${String(this.readySeconds())} s. Check that ${label} starts in a terminal, then run the block again.${tail}`,
				stderrLines,
			);
		if (this.stopped)
			return new SessionStartError(
				'other',
				`The ${label} session was stopped while starting.`,
			);
		return new SessionStartError(
			'driver-crashed',
			`The ${label} session stopped before it was ready.${tail}`,
			stderrLines,
		);
	}
}

function describeError(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

/** Starts a driver and waits for its `ready`. Rejects with a `SessionStartError` that says what went wrong. */
export async function startDriverSession(options: DriverSessionOptions): Promise<DriverSession> {
	const session = new DriverProcess(options);
	await session.ready;
	return session;
}
