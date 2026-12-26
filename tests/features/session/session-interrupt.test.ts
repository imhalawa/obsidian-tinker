import { mkdtemp, rm } from 'node:fs/promises';
import { readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
	startSessionProcess,
	type DriverSession,
	type SessionLanguage,
	type SessionNotice,
} from '../../../src/features/session';
import { FakeScheduler } from '../../support/fake-scheduler';
import { javaCommand } from '../../support/java-driver';
import { pythonCommand } from '../../support/python-driver';
import { beginBlock, plainValues, runBlock, startedPrinting } from '../../support/session-events';

let tempRoot = '';
beforeAll(async () => {
	tempRoot = await mkdtemp(join(tmpdir(), 'tinker-session-interrupt-'));
});
afterAll(async () => {
	await rm(tempRoot, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

const started: DriverSession[] = [];
afterEach(async () => {
	await Promise.all(started.splice(0).map((session) => session.stop()));
});

async function start(language: SessionLanguage, scheduler?: FakeScheduler) {
	const notices: SessionNotice[] = [];
	const session = await startSessionProcess({
		language,
		program: language === 'python' ? pythonCommand() : javaCommand,
		workingDirectory: tempRoot,
		tempRoot,
		scheduler,
		listener: { onNotice: (notice) => notices.push(notice) },
	});
	started.push(session);
	return { session, notices };
}

const cases = [
	['python', 'kept = 7', "print('started', flush=True)\nwhile True:\n    pass", 'kept'],
	['java', 'int kept = 7;', 'System.out.println("started");\nwhile (true) {}', 'kept'],
] as const;

describe.each(cases)('interrupt: %s', (language, declare, loop, read) => {
	it('ends the running block with an error and keeps the variables', async () => {
		const { session } = await start(language);
		await runBlock(session, declare);
		const block = beginBlock(session, loop);
		await block.waitForEvent(startedPrinting);
		session.interrupt();
		expect(await block.outcome).toMatchObject({ kind: 'done', ok: false });
		expect(block.events.some((event) => event.type === 'error')).toBe(true);
		expect(session.state).toBe('idle');
		expect(plainValues((await runBlock(session, read)).events)).toEqual(['7']);
	});

	it('does nothing when no block runs', async () => {
		const { session, notices } = await start(language);
		session.interrupt();
		expect((await runBlock(session, declare)).outcome).toMatchObject({
			kind: 'done',
			ok: true,
		});
		expect(notices).toEqual([]);
	});

	it('stop ends the running block and says the session was stopped', async () => {
		const { session } = await start(language);
		const block = beginBlock(session, loop);
		await block.waitForEvent(startedPrinting);
		await session.stop();
		expect(await block.outcome).toEqual({ kind: 'session-ended', cause: 'stopped' });
	});
});

describe('interrupt that the block ignores', () => {
	const ignoring = [
		'import signal',
		'signal.signal(signal.SIGINT, lambda *arguments: None)',
		"print('started', flush=True)",
		'while True:',
		'    pass',
	].join('\n');

	it('reports interrupt-ignored after 3 seconds, so the interface can offer Stop', async () => {
		const clock = new FakeScheduler();
		const { session, notices } = await start('python', clock);
		const block = beginBlock(session, ignoring);
		await block.waitForEvent(startedPrinting);
		session.interrupt();
		clock.advance(2999);
		expect(notices).toEqual([]);
		clock.advance(1);
		expect(notices).toEqual([{ type: 'interrupt-ignored' }]);
		await session.stop();
		expect(await block.outcome).toEqual({ kind: 'session-ended', cause: 'stopped' });
	});

	it('says nothing when the block ends in time', async () => {
		const clock = new FakeScheduler();
		const { session, notices } = await start('python', clock);
		const block = beginBlock(session, "print('started', flush=True)\nwhile True:\n    pass");
		await block.waitForEvent(startedPrinting);
		session.interrupt();
		await block.outcome;
		clock.advance(10_000);
		expect(notices).toEqual([]);
	});
});

describe.each(cases)('a driver killed from outside: %s', (language, declare, _loop, read) => {
	it('reports session-died and ends the block that ran, as an error', async () => {
		const before = readdirSync(tempRoot);
		const { session, notices } = await start(language);
		const block = beginBlock(
			session,
			language === 'python' ? 'input()' : 'new Scanner(System.in).nextLine()',
		);
		await block.waitForEvent((event) => event.type === 'need-input');
		process.kill(session.pid ?? 0, 'SIGKILL');
		expect(await block.outcome).toEqual({ kind: 'session-ended', cause: 'died' });
		expect(block.events.at(-1)).toMatchObject({ type: 'error', kind: 'session-died' });
		expect(notices).toEqual([
			expect.objectContaining({ type: 'session-died', cause: 'exited' }),
		]);
		await session.ended;
		expect(session.state).toBe('ended');
		expect(readdirSync(tempRoot)).toEqual(before);
	});

	it('reports it when the session is idle, and refuses the next block', async () => {
		const { session, notices } = await start(language);
		await runBlock(session, declare);
		process.kill(session.pid ?? 0, 'SIGKILL');
		await session.ended;
		expect(notices.map((notice) => notice.type)).toEqual(['session-died']);
		expect(await session.run('late', read, () => undefined)).toEqual({
			kind: 'rejected',
			reason: 'ended',
		});
	});
});
