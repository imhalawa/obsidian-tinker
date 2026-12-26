import { existsSync, readdirSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
	SessionStartError,
	startSessionProcess,
	type DriverSession,
	type SessionLanguage,
} from '../../../src/features/session';
import { isAlive, livingInGroup } from '../../support/is-alive';
import { pythonCommand } from '../../support/python-driver';
import { javaCommand } from '../../support/java-driver';
import { plainValues, printed, runBlock } from '../../support/session-events';

let tempRoot = '';
beforeAll(async () => {
	tempRoot = await mkdtemp(join(tmpdir(), 'tinker-session-test-'));
});
afterAll(async () => {
	await rm(tempRoot, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

const started: DriverSession[] = [];
afterEach(async () => {
	await Promise.all(started.splice(0).map((session) => session.stop()));
});

const programs: Record<SessionLanguage, string> = {
	python: pythonCommand(),
	java: javaCommand,
};

async function start(language: SessionLanguage, program: string = programs[language]) {
	const session = await startSessionProcess({
		language,
		program,
		workingDirectory: tempRoot,
		tempRoot,
		listener: { onNotice: () => undefined },
	});
	started.push(session);
	return session;
}

const languages = [
	['python', 'x = 41', 'x + 1', 'print("hi")', 'input()'],
	[
		'java',
		'int x = 41;',
		'x + 1',
		'System.out.println("hi");',
		'new Scanner(System.in).nextLine()',
	],
] as const;

describe.each(languages)('session process: %s', (language, declare, use, print, ask) => {
	it('starts the driver and waits for ready', async () => {
		const session = await start(language);
		expect(session.state).toBe('idle');
		expect(session.pid).toBeTypeOf('number');
	});

	it('runs two blocks that share their variables', async () => {
		const session = await start(language);
		const first = await runBlock(session, declare);
		const second = await runBlock(session, use);
		expect(first.outcome).toMatchObject({ kind: 'done', ok: true });
		expect(second.outcome).toMatchObject({ kind: 'done', ok: true });
		expect(plainValues(second.events)).toEqual(['42']);
	});

	it('sends what a block prints', async () => {
		const session = await start(language);
		const report = await runBlock(session, print);
		expect(printed(report.events)).toBe('hi\n');
	});

	it('gives a line of input to a block that asks for one', async () => {
		const session = await start(language);
		const report = await runBlock(session, ask, ['Ada']);
		expect(report.events.map((event) => event.type)).toContain('need-input');
		expect(plainValues(report.events)).toEqual([language === 'python' ? "'Ada'" : '"Ada"']);
	});

	it('is busy while a block runs, and rejects a second block', async () => {
		const session = await start(language);
		const running = session.run('slow', ask, () => undefined);
		expect(session.state).toBe('running');
		expect(await session.run('second', declare, () => undefined)).toEqual({
			kind: 'rejected',
			reason: 'busy',
		});
		session.endInput();
		await running;
		expect(session.state).toBe('idle');
	});

	it('stop kills the driver and everything it started, and removes its folder', async () => {
		const before = readdirSync(tempRoot);
		const session = await start(language);
		const pid = session.pid ?? 0;
		expect(readdirSync(tempRoot)).toHaveLength(before.length + 1);
		await session.stop();
		await session.ended;
		expect(isAlive(pid)).toBe(false);
		expect(livingInGroup(pid)).toEqual([]);
		expect(readdirSync(tempRoot)).toEqual(before);
		expect(session.state).toBe('ended');
	});

	it('rejects a block after the session ended', async () => {
		const session = await start(language);
		await session.stop();
		expect(await session.run('late', declare, () => undefined)).toEqual({
			kind: 'rejected',
			reason: 'ended',
		});
	});

	it('names the command when it is not found, and leaves no folder', async () => {
		const before = readdirSync(tempRoot);
		const error = await start(language, 'tinker-no-such-command').catch(
			(reason: unknown) => reason,
		);
		expect(error).toBeInstanceOf(SessionStartError);
		expect(error).toMatchObject({ reason: 'command-not-found' });
		expect((error as Error).message).toContain('tinker-no-such-command');
		expect(readdirSync(tempRoot)).toEqual(before);
	});
});

describe('session process: a driver that crashes while starting', () => {
	it('reports what the driver printed on its error stream', async () => {
		// Node cannot run the Python file: it prints a syntax error and exits.
		const error = await start('python', process.execPath).catch((reason: unknown) => reason);
		expect(error).toBeInstanceOf(SessionStartError);
		expect(error).toMatchObject({ reason: 'driver-crashed' });
		expect((error as Error).message).toContain('SyntaxError');
		expect(existsSync(tempRoot)).toBe(true);
	});
});
