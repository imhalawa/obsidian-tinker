import { describe, expect, it } from 'vitest';
import {
	createSessionQueue,
	type QueueBlock,
	type QueueState,
	type RunEvent,
	type SessionLanguage,
} from '../../../src/features/session';
import { printed } from '../../support/session-events';
import { useSessions } from '../../support/session-fixture';

const startSession = useSessions();

/** A block that prints its name after a short wait, so later blocks really have to wait. */
function slowPrint(language: SessionLanguage, name: string): string {
	return language === 'python'
		? `import time\ntime.sleep(0.3)\nprint('${name}')`
		: `Thread.sleep(300);\nSystem.out.println("${name}");`;
}

const failing = (language: SessionLanguage) =>
	language === 'python' ? "raise ValueError('bad')" : 'throw new IllegalStateException("bad");';

const askingForInput = (language: SessionLanguage) =>
	language === 'python' ? 'input()' : 'new Scanner(System.in).nextLine()';

function block(id: string, code: string, events: RunEvent[] = []): QueueBlock {
	return { id, code, onEvent: (event) => events.push(event) };
}

async function setup(language: SessionLanguage) {
	const { session } = await startSession(language);
	const states: string[] = [];
	const queue = createSessionQueue(session, {
		onStateChange: (id: string, state: QueueState) => states.push(`${id}:${state}`),
	});
	return { session, queue, states };
}

describe.each(['python', 'java'] as const)('session queue: %s', (language) => {
	it('runs three blocks one after the other, in the order they came', async () => {
		const { queue, states } = await setup(language);
		const events: RunEvent[] = [];
		const runs = ['a', 'b', 'c'].map((name) =>
			queue.enqueue(block(name, slowPrint(language, name), events)),
		);
		expect(runs.map((run) => run.state())).toEqual(['running', 'waiting', 'waiting']);
		const outcomes = await Promise.all(runs.map((run) => run.outcome));
		expect(outcomes.map((outcome) => outcome.kind)).toEqual(['done', 'done', 'done']);
		expect(printed(events)).toBe('a\nb\nc\n');
		expect(states).toEqual([
			'a:running',
			'b:waiting',
			'c:waiting',
			'a:finished',
			'b:running',
			'b:finished',
			'c:running',
			'c:finished',
		]);
	});

	it('takes a waiting block out of the queue, and never runs it', async () => {
		const { queue, session } = await setup(language);
		const events: RunEvent[] = [];
		const first = queue.enqueue(block('a', askingForInput(language), events));
		const second = queue.enqueue(block('b', slowPrint(language, 'b'), events));
		const third = queue.enqueue(block('c', slowPrint(language, 'c'), events));
		expect(queue.cancelWaiting('b')).toBe(true);
		expect(queue.cancelWaiting('a')).toBe(false);
		session.sendInput('x');
		expect((await first.outcome).kind).toBe('done');
		expect(await second.outcome).toEqual({ kind: 'cancelled' });
		expect(second.state()).toBe('cancelled');
		expect((await third.outcome).kind).toBe('done');
		expect(printed(events)).toBe('c\n');
	});

	it('takes every waiting block out, and leaves the running one', async () => {
		const { queue, session } = await setup(language);
		const first = queue.enqueue(block('a', askingForInput(language)));
		const waiting = [queue.enqueue(block('b', 'x')), queue.enqueue(block('c', 'x'))];
		queue.cancelAllWaiting();
		expect(first.state()).toBe('running');
		expect(await Promise.all(waiting.map((run) => run.outcome))).toEqual([
			{ kind: 'cancelled' },
			{ kind: 'cancelled' },
		]);
		session.sendInput('x');
		expect((await first.outcome).kind).toBe('done');
	});

	it('refuses a block when the session is stopping, and cancels the ones that wait', async () => {
		const { queue } = await setup(language);
		const first = queue.enqueue(block('a', askingForInput(language)));
		const second = queue.enqueue(block('b', 'x'));
		const stopping = queue.stop();
		const late = queue.enqueue(block('c', 'x'));
		expect(await late.outcome).toEqual({ kind: 'rejected', reason: 'stopping' });
		await stopping;
		expect(await first.outcome).toEqual({ kind: 'session-ended', cause: 'stopped' });
		expect(await second.outcome).toEqual({ kind: 'cancelled' });
	});

	it('refuses a block after the session ended', async () => {
		const { queue, session } = await setup(language);
		await session.stop();
		const run = queue.enqueue(block('a', 'x'));
		expect(await run.outcome).toEqual({ kind: 'rejected', reason: 'ended' });
	});

	it('cancels the waiting blocks when the driver dies', async () => {
		const { queue, session } = await setup(language);
		const first = queue.enqueue(block('a', askingForInput(language)));
		const second = queue.enqueue(block('b', 'x'));
		process.kill(session.pid ?? 0, 'SIGKILL');
		expect(await first.outcome).toEqual({ kind: 'session-ended', cause: 'died' });
		expect(await second.outcome).toEqual({ kind: 'rejected', reason: 'ended' });
	});
});

describe.each(['python', 'java'] as const)('run all: %s', (language) => {
	it('runs every block top to bottom when none fails', async () => {
		const { queue } = await setup(language);
		const events: RunEvent[] = [];
		const outcomes = await queue.runAll(
			['a', 'b'].map((name) =>
				block(
					name,
					language === 'python' ? `print('${name}')` : `System.out.println("${name}");`,
					events,
				),
			),
		);
		expect(outcomes.map((outcome) => outcome.kind)).toEqual(['done', 'done']);
		expect(printed(events)).toBe('a\nb\n');
	});

	it('stops at the first error, so the blocks after it never run', async () => {
		const { queue } = await setup(language);
		const events: RunEvent[] = [];
		const outcomes = await queue.runAll([
			block('a', slowPrint(language, 'a'), events),
			block('b', failing(language), events),
			block('c', slowPrint(language, 'c'), events),
			block('d', slowPrint(language, 'd'), events),
		]);
		expect(outcomes).toEqual([
			expect.objectContaining({ kind: 'done', ok: true }),
			expect.objectContaining({ kind: 'done', ok: false }),
			{ kind: 'cancelled' },
			{ kind: 'cancelled' },
		]);
		expect(printed(events)).toBe('a\n');
	});

	it('stops when a block is interrupted', async () => {
		const { queue, session } = await setup(language);
		const events: RunEvent[] = [];
		const loop =
			language === 'python'
				? "print('started', flush=True)\nwhile True:\n    pass"
				: 'System.out.println("started");\nwhile (true) {}';
		const all = queue.runAll([
			block('a', loop, events),
			block('b', slowPrint(language, 'b'), events),
		]);
		await waitUntil(() => printed(events).includes('started'));
		session.interrupt();
		expect(await all).toEqual([
			expect.objectContaining({ kind: 'done', ok: false }),
			{ kind: 'cancelled' },
		]);
	});

	it('does not take out blocks that were queued by hand after it', async () => {
		const { queue } = await setup(language);
		const events: RunEvent[] = [];
		const all = queue.runAll([block('a', failing(language), events), block('b', 'x', events)]);
		const lone = queue.enqueue(block('lone', slowPrint(language, 'lone'), events));
		expect((await all).map((outcome) => outcome.kind)).toEqual(['done', 'cancelled']);
		expect((await lone.outcome).kind).toBe('done');
		expect(printed(events)).toBe('lone\n');
	});
});

async function waitUntil(condition: () => boolean): Promise<void> {
	const deadline = Date.now() + 15000;
	while (!condition()) {
		if (Date.now() > deadline) throw new Error('timed out');
		await new Promise((resolve) => setTimeout(resolve, 10));
	}
}

describe('session queue: block ids', () => {
	it('refuses a block whose id is queued or running, and runs the others on', async () => {
		const { session } = await startSession('python');
		const queue = createSessionQueue(session);
		const events: RunEvent[] = [];
		const first = queue.enqueue(block('same', slowPrint('python', 'first'), events));
		const waiting = queue.enqueue(block('other', slowPrint('python', 'other'), events));
		const again = queue.enqueue(block('same', slowPrint('python', 'again'), events));
		const againWaiting = queue.enqueue(block('other', slowPrint('python', 'again'), events));
		expect(await again.outcome).toEqual({ kind: 'rejected', reason: 'duplicate-id' });
		expect(await againWaiting.outcome).toEqual({ kind: 'rejected', reason: 'duplicate-id' });
		expect((await Promise.all([first.outcome, waiting.outcome])).map((o) => o.kind)).toEqual([
			'done',
			'done',
		]);
		expect(printed(events)).toBe('first\nother\n');
	});

	it('accepts the id again once its block has finished', async () => {
		const { session } = await startSession('python');
		const queue = createSessionQueue(session);
		await queue.enqueue(block('again', '1')).outcome;
		expect((await queue.enqueue(block('again', '1')).outcome).kind).toBe('done');
	});
});
