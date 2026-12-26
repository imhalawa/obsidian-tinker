import { OutputLog } from '../output-log';
import type { RunHandle, RunListeners, RunRequest, RunResult } from '../runner';
import type { BlockEvent, BlockState, SavedRun, Scheduler } from './block-state';

export interface BlockSessionOptions {
	start(request: RunRequest, listeners: RunListeners): RunHandle;
	scheduler: Scheduler;
	/** A function reads the current setting each time, so changes reach blocks that already exist. */
	waitingAfterMilliseconds: number | (() => number);
	maxLines: number | (() => number);
}

const read = (value: number | (() => number)): number =>
	typeof value === 'number' ? value : value();

type Listener = (event: BlockEvent) => void;

/** Everything about one block that runs: its program, its output and its state. No Obsidian, no DOM. */
export class BlockSession {
	state: BlockState = { kind: 'idle' };
	log: OutputLog;
	private handle: RunHandle | null = null;
	private finishing: Promise<void> = Promise.resolve();
	private waitTimer: unknown = null;
	private lastOutputOpen = false;
	private inputClosed = false;
	private disposed = false;
	private runs = 0;
	private readonly listeners = new Set<Listener>();

	constructor(private readonly options: BlockSessionOptions) {
		this.log = new OutputLog(read(options.maxLines));
	}

	/** True while the program runs and its input has not been ended. */
	get inputOpen(): boolean {
		return this.state.kind === 'running' && !this.inputClosed;
	}

	/** True while the block runs or waits for its turn in a session. */
	get active(): boolean {
		return this.state.kind === 'running' || this.state.kind === 'waiting';
	}

	/** True when an interrupt would reach the running block. Only runs in a session can be interrupted. */
	get canInterrupt(): boolean {
		return this.state.kind === 'running' && this.handle?.interrupt !== undefined;
	}

	subscribe(listener: Listener): () => void {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	run(request: RunRequest): void {
		if (this.disposed || this.active) return;
		const token = ++this.runs;
		// A session may report while `start` is still running, so the state is already running then.
		const current = () => token === this.runs && this.active;
		const oldLog = this.log;
		this.log = new OutputLog(read(this.options.maxLines));
		this.lastOutputOpen = false;
		this.inputClosed = false;
		this.emit({ kind: 'cleared' });
		this.state = {
			kind: 'running',
			startedAt: this.options.scheduler.now(),
			waitingForInput: false,
		};
		let handle: RunHandle;
		try {
			handle = this.options.start(request, {
				onOutput: (stream, text) => this.receive(stream, text),
				onWaitingForTurn: (waiting) => current() && this.setWaitingForTurn(waiting),
				onInputRequested: () => current() && this.setWaiting(true),
				onInterruptIgnored: () => current() && this.noteInterruptIgnored(),
			});
		} catch (error) {
			this.runs++;
			this.cancelWaitingCheck();
			// The old output stays when nothing could start.
			this.log = oldLog;
			this.showLog();
			this.setState({
				kind: 'failed-to-start',
				reason: 'other',
				program: request.entry.command,
				message: error instanceof Error ? error.message : String(error),
			});
			return;
		}
		this.handle = handle;
		if (handle.reportsInputRequests) this.cancelWaitingCheck();
		// Tell the listeners the run began. News that came during `start` may have changed the state.
		this.setState(this.state);
		this.finishing = handle.result
			.catch((error: unknown): RunResult => ({
				kind: 'failed-to-start',
				reason: 'other',
				program: request.entry.command,
				message: error instanceof Error ? error.message : String(error),
			}))
			.then((result) => this.complete(handle, result));
	}

	async stop(): Promise<void> {
		if (!this.active || !this.handle) return;
		await this.handle.stop();
	}

	/** Asks the running block to stop and keeps the variables of its session. */
	interrupt(): void {
		if (this.state.kind === 'running') this.handle?.interrupt?.();
	}

	sendInput(line: string): void {
		if (this.state.kind !== 'running' || !this.handle || this.inputClosed) return;
		this.handle.writeInput(`${line}\n`);
		const kept = this.log.writeInput(line);
		this.emit({ kind: 'input', text: kept });
		this.setWaiting(false);
		this.scheduleWaitingCheck();
	}

	endInput(): void {
		if (this.state.kind !== 'running' || !this.handle) return;
		this.inputClosed = true;
		this.handle.closeInput();
		this.cancelWaitingCheck();
		this.setWaiting(false);
		this.emit({ kind: 'input-closed' });
	}

	clear(): void {
		if (this.active) return;
		this.log = new OutputLog(read(this.options.maxLines));
		this.emit({ kind: 'cleared' });
		this.setState({ kind: 'idle' });
	}

	/** Shows output saved from an earlier session of the plugin. */
	restore(saved: SavedRun): void {
		if (this.active) return;
		this.log = new OutputLog(read(this.options.maxLines));
		for (const line of saved.lines) {
			if (line.stream === 'input') this.log.writeInput(line.text);
			else this.log.write(line.stream, `${line.text}\n`);
		}
		this.showLog();
		this.setState(restoredState(saved));
	}

	/** Sends the whole log to the listeners, after telling them to start over. */
	private showLog(): void {
		this.emit({ kind: 'cleared' });
		for (const line of this.log.lines()) {
			if (line.stream === 'input') this.emit({ kind: 'input', text: line.text });
			else this.emit({ kind: 'output', stream: line.stream, text: `${line.text}\n` });
		}
	}

	/** Resolves when the current run has been fully recorded. */
	settled(): Promise<void> {
		return this.finishing;
	}

	dispose(): void {
		this.disposed = true;
		this.cancelWaitingCheck();
		if (this.active) this.handle?.stop().catch(() => undefined);
		this.listeners.clear();
	}

	private receive(stream: 'stdout' | 'stderr', text: string): void {
		if (this.disposed) return;
		this.lastOutputOpen = !text.endsWith('\n');
		this.log.write(stream, text);
		this.emit({ kind: 'output', stream, text });
		this.setWaiting(false);
		this.scheduleWaitingCheck();
	}

	private scheduleWaitingCheck(): void {
		this.cancelWaitingCheck();
		// A session says when the block asks for input, so the output is not read for a prompt.
		if (this.inputClosed || this.handle?.reportsInputRequests) return;
		this.waitTimer = this.options.scheduler.setTimer(() => {
			this.waitTimer = null;
			if (this.state.kind === 'running' && this.lastOutputOpen) this.setWaiting(true);
		}, read(this.options.waitingAfterMilliseconds));
	}

	private cancelWaitingCheck(): void {
		if (this.waitTimer !== null) this.options.scheduler.clearTimer(this.waitTimer);
		this.waitTimer = null;
	}

	private setWaiting(waiting: boolean): void {
		if (this.state.kind !== 'running' || this.state.waitingForInput === waiting) return;
		if (waiting && this.inputClosed) return;
		this.setState({ ...this.state, waitingForInput: waiting });
	}

	private setWaitingForTurn(waiting: boolean): void {
		if (waiting && this.state.kind === 'running') this.setState({ kind: 'waiting' });
		else if (!waiting && this.state.kind === 'waiting')
			this.setState({
				kind: 'running',
				startedAt: this.options.scheduler.now(),
				waitingForInput: false,
			});
	}

	private noteInterruptIgnored(): void {
		if (this.state.kind === 'running') this.setState({ ...this.state, interruptIgnored: true });
	}

	private complete(handle: RunHandle, result: RunResult): void {
		if (this.handle !== handle) return;
		this.cancelWaitingCheck();
		this.handle = null;
		this.setState(stateAfter(result));
	}

	private setState(state: BlockState): void {
		this.state = state;
		this.emit({ kind: 'state', state });
	}

	private emit(event: BlockEvent): void {
		for (const listener of this.listeners) listener(event);
	}
}

function stateAfter(result: RunResult): BlockState {
	if (result.kind === 'stopped') {
		return {
			kind: 'stopped',
			durationMs: result.durationMs,
			...(result.variablesLost ? { variablesLost: true } : {}),
		};
	}
	if (result.kind === 'interrupted') {
		return {
			kind: 'interrupted',
			durationMs: result.durationMs,
			...(result.runNumber === undefined ? {} : { runNumber: result.runNumber }),
		};
	}
	if (result.kind === 'failed-to-start') {
		return {
			kind: 'failed-to-start',
			reason: result.reason,
			program: result.program,
			message: result.message,
		};
	}
	const { exitCode, signal, durationMs } = result;
	const failed = exitCode !== 0;
	return {
		kind: failed ? 'failed' : 'finished',
		exitCode,
		signal,
		durationMs,
		...(result.runNumber === undefined ? {} : { runNumber: result.runNumber }),
	};
}

function restoredState(saved: SavedRun): BlockState {
	const { exitCode, durationMs } = saved;
	const signal = saved.signal ?? null;
	if (saved.outcome === 'interrupted') return { kind: 'interrupted', durationMs };
	if (saved.outcome === 'failed')
		return { kind: 'failed', exitCode: null, signal: null, durationMs };
	if (exitCode === null && signal === null) return { kind: 'stopped', durationMs };
	return { kind: exitCode === 0 ? 'finished' : 'failed', exitCode, signal, durationMs };
}
