import { afterEach, describe, expect, it } from 'vitest';
import { isAlive } from '../../support/is-alive';
import {
	MAX_MESSAGE_LENGTH,
	SessionStartError,
	startDriverSession,
	type DriverSession,
	type SessionNotice,
} from '../../../src/features/session';
import { FakeScheduler } from '../../support/fake-scheduler';
import { beginBlock, runBlock } from '../../support/session-events';

/** A small Node program that speaks the driver protocol however a test needs. */
const prelude = `
const send = (message) => process.stdout.write(JSON.stringify(message) + '\\n');
const raw = (text) => process.stdout.write(text);
let buffer = '';
const onMessage = (handler) => process.stdin.on('data', (chunk) => {
	buffer += chunk;
	for (;;) {
		const end = buffer.indexOf('\\n');
		if (end < 0) return;
		const line = buffer.slice(0, end);
		buffer = buffer.slice(end + 1);
		handler(JSON.parse(line));
	}
});
`;

const started: DriverSession[] = [];
afterEach(async () => {
	await Promise.all(started.splice(0).map((session) => session.stop()));
});

async function startScript(
	body: string,
	extra: { clock?: FakeScheduler; maxBadLines?: number } = {},
) {
	const notices: SessionNotice[] = [];
	const session = await startDriverSession({
		invocation: { program: process.execPath, args: ['-e', prelude + body] },
		workingDirectory: process.cwd(),
		label: 'Test',
		listener: { onNotice: (notice) => notices.push(notice) },
		scheduler: extra.clock,
		maxBadLines: extra.maxBadLines,
	});
	started.push(session);
	return { session, notices };
}

const ready = "send({ type: 'ready' });\n";
const quietly = 'setInterval(() => undefined, 1000);\n';

describe('start', () => {
	it('fails with a timeout when the driver never says ready, and kills it', async () => {
		const clock = new FakeScheduler();
		const pending = startDriverSession({
			invocation: { program: process.execPath, args: ['-e', quietly] },
			workingDirectory: process.cwd(),
			label: 'Test',
			listener: { onNotice: () => undefined },
			scheduler: clock,
			readyTimeoutMilliseconds: 5000,
		}).catch((error: unknown) => error);
		clock.advance(5000);
		const error = await pending;
		expect(error).toBeInstanceOf(SessionStartError);
		expect(error).toMatchObject({ reason: 'timeout' });
	});

	it('waits a full minute for a slow driver, and then says what to do', async () => {
		const clock = new FakeScheduler();
		let settled = false;
		const pending = startDriverSession({
			invocation: { program: process.execPath, args: ['-e', quietly] },
			workingDirectory: process.cwd(),
			label: 'Java',
			listener: { onNotice: () => undefined },
			scheduler: clock,
		}).catch((error: unknown) => error);
		void pending.then(() => (settled = true));
		clock.advance(59_999);
		await new Promise((resolve) => setTimeout(resolve, 50));
		expect(settled).toBe(false);
		clock.advance(1);
		const error = await pending;
		expect((error as Error).message).toBe(
			'The Java session did not become ready within 60 s. Check that Java starts in a terminal, then run the block again.',
		);
	});

	it('stops a driver that is still starting when the start is aborted', async () => {
		const abort = new AbortController();
		const pending = startDriverSession({
			invocation: { program: process.execPath, args: ['-e', quietly] },
			workingDirectory: process.cwd(),
			label: 'Test',
			listener: { onNotice: () => undefined },
			signal: abort.signal,
		}).catch((error: unknown) => error);
		abort.abort();
		expect(await pending).toMatchObject({
			reason: 'other',
			message: 'The Test session was stopped while starting.',
		});
	});

	it('stops a driver at once when the signal is already aborted', async () => {
		const abort = new AbortController();
		abort.abort();
		const error = await startDriverSession({
			invocation: { program: process.execPath, args: ['-e', quietly] },
			workingDirectory: process.cwd(),
			label: 'Test',
			listener: { onNotice: () => undefined },
			signal: abort.signal,
		}).catch((reason: unknown) => reason);
		expect(error).toMatchObject({ reason: 'other' });
	});

	it('reports a driver that exits at once, with the end of its error output', async () => {
		const error = await startDriverSession({
			invocation: {
				program: process.execPath,
				args: ['-e', "console.error('first'); console.error('second'); process.exit(3)"],
			},
			workingDirectory: process.cwd(),
			label: 'Test',
			listener: { onNotice: () => undefined },
		}).catch((reason: unknown) => reason);
		expect(error).toMatchObject({ reason: 'driver-crashed', stderrLines: ['first', 'second'] });
		expect((error as Error).message).toBe(
			'The Test session stopped before it was ready.\nfirst\nsecond',
		);
	});
});

describe('bad lines from the driver', () => {
	const noisy =
		ready +
		`onMessage((message) => {
	raw('this is not json\\n');
	raw(JSON.stringify({ type: 'nonsense' }) + '\\n');
	raw('x'.repeat(${String(MAX_MESSAGE_LENGTH + 10)}) + '\\n');
	send({ type: 'done', id: 'another', ok: true });
	send({ type: 'out', stream: 'stdout', text: 'still here' });
	send({ type: 'done', id: message.id, ok: true });
});`;

	it('drops each one, tells the interface why, and keeps going', async () => {
		const { session, notices } = await startScript(noisy);
		const report = await runBlock(session, 'x');
		expect(report.outcome).toMatchObject({ kind: 'done', ok: true });
		expect(report.events).toEqual([{ type: 'out', stream: 'stdout', text: 'still here' }]);
		expect(notices).toEqual([
			{ type: 'bad-line', reason: 'not-json', count: 1 },
			{ type: 'bad-line', reason: 'unknown-type', count: 2 },
			{ type: 'bad-line', reason: 'too-long', count: 3 },
			{ type: 'bad-line', reason: 'unexpected', count: 4 },
		]);
	});

	it('stops the session after 50 bad lines and ends the block as an error', async () => {
		const flood =
			ready +
			"onMessage(() => { for (let line = 0; line < 80; line += 1) raw('garbage ' + line + '\\n'); });";
		const { session, notices } = await startScript(flood);
		const block = beginBlock(session, 'x');
		expect(await block.outcome).toEqual({ kind: 'session-ended', cause: 'died' });
		expect(block.events.at(-1)).toMatchObject({ type: 'error', kind: 'session-died' });
		const died = notices.filter((notice) => notice.type === 'session-died');
		expect(died).toEqual([expect.objectContaining({ cause: 'too-many-bad-lines' })]);
		expect(notices.filter((notice) => notice.type === 'bad-line')).toHaveLength(50);
	});

	it('ignores empty lines', async () => {
		const { session, notices } = await startScript(
			ready +
				"onMessage((m) => { raw('\\n\\n'); send({ type: 'done', id: m.id, ok: true }); });",
		);
		expect((await runBlock(session, 'x')).outcome).toMatchObject({ kind: 'done' });
		expect(notices).toEqual([]);
	});
});

describe('output outside a block', () => {
	it('reports late output as a notice', async () => {
		const { session, notices } = await startScript(
			ready +
				`onMessage((m) => { send({ type: 'done', id: m.id, ok: true });
	setTimeout(() => send({ type: 'out', stream: 'stderr', text: 'later' }), 50); });`,
		);
		await runBlock(session, 'x');
		await new Promise((resolve) => setTimeout(resolve, 300));
		expect(notices).toEqual([{ type: 'late-output', stream: 'stderr', text: 'later' }]);
	});
});

describe('what the driver says on its error stream', () => {
	it('reports only the last lines when the driver dies, however much it wrote', async () => {
		const { session, notices } = await startScript(
			ready +
				`onMessage(() => {
	for (let line = 1; line <= 200000; line += 1) process.stderr.write('line ' + line + '\\n');
	setTimeout(() => process.exit(1), 300);
});`,
		);
		const block = beginBlock(session, 'x');
		expect(await block.outcome).toEqual({ kind: 'session-ended', cause: 'died' });
		const [died] = notices;
		const lines = died?.type === 'session-died' ? died.stderrLines : [];
		expect(lines).toHaveLength(20);
		expect(lines.at(-1)).toBe('line 200000');
		expect(lines.at(0)).toBe('line 199981');
	});
});

describe('blocks', () => {
	it('rejects code that is too large for one message, without sending it', async () => {
		const { session } = await startScript(ready + quietly);
		const outcome = await session.run(
			'big',
			'x'.repeat(MAX_MESSAGE_LENGTH + 1),
			() => undefined,
		);
		expect(outcome).toEqual({ kind: 'rejected', reason: 'too-large' });
		expect(session.state).toBe('idle');
	});

	it('sends run, input and end-input as one line each', async () => {
		const { session } = await startScript(
			ready +
				`const seen = [];
onMessage((m) => {
	seen.push(m.type);
	if (m.type === 'run') send({ type: 'need-input' });
	if (m.type === 'end-input') {
		send({ type: 'out', stream: 'stdout', text: seen.join(',') });
		send({ type: 'done', id: 'a', ok: true });
	}
});`,
		);
		const events: string[] = [];
		const outcome = session.run('a', 'x', (event) => {
			if (event.type === 'need-input') {
				session.sendInput('line');
				session.endInput();
			}
			if (event.type === 'out') events.push(event.text);
		});
		expect(await outcome).toMatchObject({ kind: 'done', ok: true });
		expect(events).toEqual(['run,input,end-input']);
	});

	it('ignores input and end of input when no block runs', async () => {
		const { session, notices } = await startScript(ready + quietly);
		session.sendInput('nobody asked');
		session.endInput();
		expect(notices).toEqual([]);
	});
});

describe('a consumer that throws', () => {
	const chatty = (id = 'm.id') =>
		ready +
		`onMessage((m) => {
	send({ type: 'out', stream: 'stdout', text: 'one' });
	send({ type: 'out', stream: 'stdout', text: 'two' });
	send({ type: 'done', id: ${id}, ok: true });
});`;

	it('does not lose the rest of the output or leave the block unsettled when onEvent throws', async () => {
		const { session, notices } = await startScript(chatty());
		const seen: string[] = [];
		const outcome = await session.run('a', 'x', (event) => {
			if (event.type === 'out') seen.push(event.text);
			throw new Error('the interface broke');
		});
		expect(outcome).toMatchObject({ kind: 'done', ok: true });
		expect(seen).toEqual(['one', 'two']);
		expect(session.state).toBe('idle');
		expect(notices).toContainEqual({
			type: 'consumer-error',
			message: 'the interface broke',
		});
	});

	it('keeps going when onNotice throws too', async () => {
		const session = await startDriverSession({
			invocation: {
				program: process.execPath,
				args: [
					'-e',
					prelude +
						ready +
						"onMessage((m) => { raw('garbage\\n'); send({ type: 'done', id: m.id, ok: true }); });",
				],
			},
			workingDirectory: process.cwd(),
			label: 'Test',
			listener: {
				onNotice: () => {
					throw new Error('no one listens');
				},
			},
		});
		started.push(session);
		expect(await runBlock(session, 'x').then((report) => report.outcome)).toMatchObject({
			kind: 'done',
		});
	});

	it('resolves ended even when onEnded throws', async () => {
		const session = await startDriverSession({
			invocation: { program: process.execPath, args: ['-e', prelude + ready + quietly] },
			workingDirectory: process.cwd(),
			label: 'Test',
			listener: { onNotice: () => undefined },
			onEnded: () => Promise.reject(new Error('clean-up failed')),
		});
		await session.stop();
		await expect(session.ended).resolves.toBeUndefined();
	});
});

describe('how the end of the process is told', () => {
	it('reports a crash as died, even when stop is called after the process was gone', async () => {
		// A grandchild keeps the pipes open, so the exit is handled a moment after the process is gone.
		const { session, notices } = await startScript(
			ready +
				`onMessage(() => {
	require('node:child_process').spawn(process.execPath, ['-e', 'setTimeout(() => undefined, 3000)'], { stdio: 'inherit' });
	process.exit(3);
});`,
		);
		const block = beginBlock(session, 'x');
		const pid = session.pid ?? 0;
		const deadline = Date.now() + 10000;
		while (isAlive(pid) && Date.now() < deadline)
			await new Promise((resolve) => setTimeout(resolve, 2));
		await session.stop();
		expect(await block.outcome).toEqual({ kind: 'session-ended', cause: 'died' });
		expect(notices.map((notice) => notice.type)).toContain('session-died');
	});
});

describe('a done message without the id of the block', () => {
	it('does not end the block, and counts as a bad line', async () => {
		const { session, notices } = await startScript(
			ready +
				`onMessage((m) => { send({ type: 'done', ok: true });
	setTimeout(() => send({ type: 'done', id: m.id, ok: false }), 100); });`,
		);
		const outcome = await session.run('a', 'x', () => undefined);
		expect(outcome).toMatchObject({ kind: 'done', ok: false });
		expect(notices).toEqual([{ type: 'bad-line', reason: 'unexpected', count: 1 }]);
	});
});
