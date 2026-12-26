import type { DriverSession, RunEvent, RunOutcome } from './session-types';

export type QueueState = 'waiting' | 'running' | 'finished' | 'cancelled';

export interface QueueBlock {
	/** Names the run to the driver. Unique among the blocks that are queued or running. */
	readonly id: string;
	readonly code: string;
	readonly onEvent: (event: RunEvent) => void;
}

export interface QueuedRun {
	readonly id: string;
	state(): QueueState;
	/** Resolves when the block ends, or is taken out of the queue, or is refused. */
	readonly outcome: Promise<RunOutcome>;
}

export interface QueueListener {
	onStateChange(id: string, state: QueueState): void;
}

export interface SessionQueue {
	/** Adds a block to the end. It runs when the ones before it are done. */
	enqueue(block: QueueBlock): QueuedRun;
	/** Takes a waiting block out. Returns false when it is not waiting, such as when it already runs. */
	cancelWaiting(id: string): boolean;
	cancelAllWaiting(): void;
	/** Queues every block. The first error, interrupt or end of the session takes the rest out. */
	runAll(blocks: readonly QueueBlock[]): Promise<RunOutcome[]>;
	/** True while a block runs or waits. */
	busy(): boolean;
	/** Takes the waiting blocks out, refuses new ones, and stops the session. */
	stop(): Promise<void>;
}

interface Entry {
	readonly block: QueueBlock;
	/** Blocks queued by one `runAll` share a batch. */
	readonly batch: symbol | undefined;
	state: QueueState;
	readonly settle: (outcome: RunOutcome) => void;
}

const isFailure = (outcome: RunOutcome): boolean => outcome.kind !== 'done' || !outcome.ok;

/** Runs the blocks of one session one at a time. It never talks to the driver except through `run`. */
export function createSessionQueue(
	session: DriverSession,
	listener: QueueListener = { onStateChange: () => undefined },
): SessionQueue {
	const waiting: Entry[] = [];
	let running: Entry | undefined;
	let stopping = false;

	function setState(entry: Entry, state: QueueState): void {
		entry.state = state;
		listener.onStateChange(entry.block.id, state);
	}

	function take(entry: Entry, outcome: RunOutcome): void {
		const position = waiting.indexOf(entry);
		if (position >= 0) waiting.splice(position, 1);
		setState(entry, 'cancelled');
		entry.settle(outcome);
	}

	function takeBatch(batch: symbol | undefined, outcome: RunOutcome): void {
		if (batch === undefined) return;
		for (const entry of waiting.filter((candidate) => candidate.batch === batch))
			take(entry, outcome);
	}

	function finish(entry: Entry, outcome: RunOutcome): void {
		running = undefined;
		setState(entry, 'finished');
		entry.settle(outcome);
		const sessionGone =
			outcome.kind === 'session-ended' ||
			(outcome.kind === 'rejected' && outcome.reason === 'ended');
		if (sessionGone)
			for (const left of [...waiting]) take(left, { kind: 'rejected', reason: 'ended' });
		else if (isFailure(outcome)) takeBatch(entry.batch, { kind: 'cancelled' });
		next();
	}

	function next(): void {
		if (running !== undefined) return;
		const entry = waiting.shift();
		if (entry === undefined) return;
		running = entry;
		setState(entry, 'running');
		void session
			.run(entry.block.id, entry.block.code, entry.block.onEvent)
			.then((outcome) => finish(entry, outcome));
	}

	function add(block: QueueBlock, batch: symbol | undefined): QueuedRun {
		const idTaken =
			running?.block.id === block.id || waiting.some((e) => e.block.id === block.id);
		const refusal: RunOutcome | undefined = stopping
			? { kind: 'rejected', reason: 'stopping' }
			: session.state === 'ended'
				? { kind: 'rejected', reason: 'ended' }
				: idTaken
					? { kind: 'rejected', reason: 'duplicate-id' }
					: undefined;
		if (refusal !== undefined)
			return { id: block.id, state: () => 'cancelled', outcome: Promise.resolve(refusal) };
		let settle: (outcome: RunOutcome) => void = () => undefined;
		const outcome = new Promise<RunOutcome>((resolve) => (settle = resolve));
		const entry: Entry = { block, batch, state: 'waiting', settle };
		const startsNow = running === undefined && waiting.length === 0;
		waiting.push(entry);
		if (startsNow) next();
		else listener.onStateChange(block.id, 'waiting');
		return { id: block.id, state: () => entry.state, outcome };
	}

	return {
		enqueue: (block) => add(block, undefined),
		busy: () => running !== undefined || waiting.length > 0,
		cancelWaiting(id) {
			const entry = waiting.find((candidate) => candidate.block.id === id);
			if (entry === undefined) return false;
			take(entry, { kind: 'cancelled' });
			return true;
		},
		cancelAllWaiting() {
			for (const entry of [...waiting]) take(entry, { kind: 'cancelled' });
		},
		runAll(blocks) {
			const batch = Symbol('run all');
			const runs = blocks.map((block) => add(block, batch));
			return Promise.all(runs.map((run) => run.outcome));
		},
		async stop() {
			stopping = true;
			for (const entry of [...waiting]) take(entry, { kind: 'cancelled' });
			await session.stop();
		},
	};
}
