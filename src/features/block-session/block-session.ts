import { OutputLog } from '../output-log';
import type { RunHandle, RunListeners, RunRequest, RunResult } from '../runner';
import type { BlockEvent, BlockState, SavedRun, Scheduler } from './block-state';

export interface BlockSessionOptions {
	start(request: RunRequest, listeners: RunListeners): RunHandle;
	scheduler: Scheduler;
	waitingAfterMilliseconds: number;
	maxLines: number;
}

type Listener = (event: BlockEvent) => void;

/** Everything about one block that runs: its program, its output and its state. No Obsidian, no DOM. */
export class BlockSession {
	state: BlockState = { kind: 'idle' };
	log: OutputLog;
	private handle: RunHandle | null = null;
	private finishing: Promise<void> = Promise.resolve();
	private waitTimer: unknown = null;
	private readonly listeners = new Set<Listener>();

	constructor(private readonly options: BlockSessionOptions) {
		this.log = new OutputLog(options.maxLines);
	}

	subscribe(listener: Listener): () => void {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	run(request: RunRequest): void {
		if (this.state.kind === 'running') return;
		this.log = new OutputLog(this.options.maxLines);
		this.emit({ kind: 'cleared' });
		const handle = this.options.start(request, {
			onOutput: (stream, text) => this.receive(stream, text),
		});
		this.handle = handle;
		this.setState({
			kind: 'running',
			startedAt: this.options.scheduler.now(),
			waitingForInput: false,
		});
		this.finishing = handle.result.then((result) => this.complete(handle, result));
	}

	async stop(): Promise<void> {
		if (this.state.kind !== 'running' || !this.handle) return;
		await this.handle.stop();
	}

	sendInput(line: string): void {
		if (this.state.kind !== 'running' || !this.handle) return;
		this.handle.writeInput(`${line}\n`);
		this.log.writeInput(line);
		this.emit({ kind: 'input', text: line });
		this.setWaiting(false);
		this.scheduleWaitingCheck();
	}

	endInput(): void {
		if (this.state.kind !== 'running' || !this.handle) return;
		this.handle.closeInput();
	}

	clear(): void {
		if (this.state.kind === 'running') return;
		this.log = new OutputLog(this.options.maxLines);
		this.emit({ kind: 'cleared' });
		this.setState({ kind: 'idle' });
	}

	/** Shows output saved from an earlier session of the plugin. */
	restore(saved: SavedRun): void {
		if (this.state.kind === 'running') return;
		this.log = new OutputLog(this.options.maxLines);
		for (const line of saved.lines) {
			if (line.stream === 'input') this.log.writeInput(line.text);
			else this.log.write(line.stream, `${line.text}\n`);
		}
		this.emit({ kind: 'cleared' });
		for (const line of this.log.lines()) {
			if (line.stream !== 'input')
				this.emit({ kind: 'output', stream: line.stream, text: `${line.text}\n` });
		}
		this.setState(restoredState(saved));
	}

	/** Resolves when the current run has been fully recorded. */
	settled(): Promise<void> {
		return this.finishing;
	}

	dispose(): void {
		this.cancelWaitingCheck();
		if (this.state.kind === 'running') void this.handle?.stop();
		this.listeners.clear();
	}

	private receive(stream: 'stdout' | 'stderr', text: string): void {
		this.log.write(stream, text);
		this.emit({ kind: 'output', stream, text });
		this.setWaiting(false);
		this.scheduleWaitingCheck();
	}

	private scheduleWaitingCheck(): void {
		this.cancelWaitingCheck();
		this.waitTimer = this.options.scheduler.setTimer(() => {
			this.waitTimer = null;
			if (this.state.kind === 'running' && this.log.endsWithPartialLine())
				this.setWaiting(true);
		}, this.options.waitingAfterMilliseconds);
	}

	private cancelWaitingCheck(): void {
		if (this.waitTimer !== null) this.options.scheduler.clearTimer(this.waitTimer);
		this.waitTimer = null;
	}

	private setWaiting(waiting: boolean): void {
		if (this.state.kind !== 'running' || this.state.waitingForInput === waiting) return;
		this.setState({ ...this.state, waitingForInput: waiting });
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
	if (result.kind === 'stopped') return { kind: 'stopped', durationMs: result.durationMs };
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
	return { kind: failed ? 'failed' : 'finished', exitCode, signal, durationMs };
}

function restoredState(saved: SavedRun): BlockState {
	const { exitCode, durationMs } = saved;
	if (exitCode === null) return { kind: 'stopped', durationMs };
	return { kind: exitCode === 0 ? 'finished' : 'failed', exitCode, signal: null, durationMs };
}
