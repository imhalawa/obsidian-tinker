import type { DriverSession, RunEvent, RunOutcome, SessionQueue } from '../../src/features/session';

export interface RunReport {
	readonly events: RunEvent[];
	readonly outcome: RunOutcome;
}

let counter = 0;

/** Runs a block and collects what it sent. Answers each `need-input` with the next line. */
export async function runBlock(
	session: DriverSession,
	code: string,
	inputLines: readonly string[] = [],
): Promise<RunReport> {
	counter += 1;
	const events: RunEvent[] = [];
	const lines = [...inputLines];
	const outcome = await session.run(`block-${String(counter)}`, code, (event) => {
		events.push(event);
		if (event.type === 'need-input') {
			const next = lines.shift();
			if (next === undefined) session.endInput();
			else session.sendInput(next);
		}
	});
	return { events, outcome };
}

export const plainValues = (events: readonly RunEvent[]) =>
	events.flatMap((event) => (event.type === 'value' ? [event.bundle['text/plain']] : []));

export const printed = (events: readonly RunEvent[]) =>
	events.flatMap((event) => (event.type === 'out' ? [event.text] : [])).join('');

export interface RunningBlock {
	readonly events: RunEvent[];
	readonly outcome: Promise<RunOutcome>;
	/** Resolves when an event that fits has arrived. */
	readonly waitForEvent: (predicate: (event: RunEvent) => boolean) => Promise<RunEvent>;
}

/** Starts a block and returns at once, so the test can act while it runs. */
export function beginBlock(session: DriverSession, code: string): RunningBlock {
	counter += 1;
	const events: RunEvent[] = [];
	const outcome = session.run(`block-${String(counter)}`, code, (event) => events.push(event));
	return {
		events,
		outcome,
		waitForEvent: async (predicate) => {
			const deadline = Date.now() + 15000;
			for (;;) {
				const found = events.find(predicate);
				if (found) return found;
				if (Date.now() > deadline) throw new Error('timed out waiting for the block');
				await new Promise((resolve) => setTimeout(resolve, 10));
			}
		},
	};
}

export const startedPrinting = (event: RunEvent) =>
	event.type === 'out' && event.text.includes('started');

/** Queues a block on a managed session and collects what it sent. */
export async function runQueued(
	managed: { readonly queue: SessionQueue },
	code: string,
): Promise<RunReport> {
	counter += 1;
	const events: RunEvent[] = [];
	const run = managed.queue.enqueue({
		id: `queued-${String(counter)}`,
		code,
		onEvent: (event) => events.push(event),
	});
	return { events, outcome: await run.outcome };
}
