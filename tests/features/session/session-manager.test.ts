import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { JavaCheckResult } from '../../../src/features/java-help';
import type { LanguageEntry } from '../../../src/features/language-map';
import {
	canShare,
	createSessionManager,
	SessionStartError,
	type ManagerListener,
	type PythonCheckResult,
	type SessionManager,
	type SessionLanguage,
} from '../../../src/features/session';
import { FakeScheduler } from '../../support/fake-scheduler';
import { isAlive } from '../../support/is-alive';
import { javaCommand } from '../../support/java-driver';
import { pythonCommand } from '../../support/python-driver';
import { plainValues, runQueued } from '../../support/session-events';

let tempRoot = '';
beforeAll(async () => {
	tempRoot = await mkdtemp(join(tmpdir(), 'tinker-manager-test-'));
});
afterAll(async () => {
	await rm(tempRoot, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

const managers: SessionManager[] = [];
afterEach(async () => {
	await Promise.all(managers.splice(0).map((manager) => manager.stopAll()));
});

const python = (): LanguageEntry => ({
	key: 'python',
	command: `${pythonCommand()} {file}`,
	extension: 'py',
});
const java = (): LanguageEntry => ({
	key: 'java',
	command: `${javaCommand} {file}`,
	extension: 'java',
});

interface Setup {
	languages?: LanguageEntry[];
	clock?: FakeScheduler;
	checkJava?: (command: string) => Promise<JavaCheckResult>;
	checkPython?: (command: string) => Promise<PythonCheckResult>;
}

function setup(extra: Setup = {}) {
	const ended: string[] = [];
	const listener: ManagerListener = {
		onSessionEnded: (note, language, reason) => ended.push(`${note}:${language}:${reason}`),
		onNotice: () => undefined,
		onQueueStateChange: () => undefined,
	};
	const manager = createSessionManager({
		languages: () => extra.languages ?? [python(), java()],
		workingDirectory: () => tempRoot,
		scheduler: extra.clock ?? new FakeScheduler(),
		tempRoot,
		listener,
		checks: { checkJava: extra.checkJava, checkPython: extra.checkPython },
	});
	managers.push(manager);
	return { manager, ended };
}

const declare = { python: 'x = 41', java: 'int x = 41;' } as const;
const useIt = { python: 'x + 1', java: 'x + 1' } as const;

describe('canShare', () => {
	it.each([
		['python', true],
		['java', true],
		['Python', true],
		['JAVA', true],
		['go', false],
		['rust', false],
		['', false],
	])('says %j shares: %s', (language, expected) => {
		expect(canShare(language)).toBe(expected);
	});
});

describe.each(['python', 'java'] as const)('session manager: %s', (language: SessionLanguage) => {
	it('creates a session on demand and gives the same one to the same note', async () => {
		const { manager } = setup();
		const first = await manager.sessionFor('a.md', language);
		const again = await manager.sessionFor('a.md', language);
		expect(again).toBe(first);
		expect(manager.sessions()).toEqual([{ note: 'a.md', language }]);
	});

	it('gives every note its own session, with its own variables', async () => {
		const { manager } = setup();
		const first = await manager.sessionFor('a.md', language);
		const second = await manager.sessionFor('b.md', language);
		expect(second).not.toBe(first);
		await runQueued(first, declare[language]);
		const other = await runQueued(second, useIt[language]);
		expect(other.outcome).toMatchObject({ kind: 'done', ok: false });
	});

	it('starts one session when two blocks ask at the same time', async () => {
		const { manager } = setup();
		const [first, second] = await Promise.all([
			manager.sessionFor('a.md', language),
			manager.sessionFor('a.md', language),
		]);
		expect(second).toBe(first);
		expect(manager.sessions()).toHaveLength(1);
	});

	it('shares variables between blocks of the same note', async () => {
		const { manager } = setup();
		const session = await manager.sessionFor('a.md', language);
		await runQueued(session, declare[language]);
		expect(plainValues((await runQueued(session, useIt[language])).events)).toEqual(['42']);
	});

	it('restart makes a new session with no variables, and ends the old one', async () => {
		const { manager, ended } = setup();
		const old = await manager.sessionFor('a.md', language);
		await runQueued(old, declare[language]);
		const pid = old.session.pid ?? 0;
		const fresh = await manager.restart('a.md', language);
		expect(fresh).not.toBe(old);
		expect(old.session.state).toBe('ended');
		expect(isAlive(pid)).toBe(false);
		expect(ended).toEqual([`a.md:${language}:restarted`]);
		const lost = await runQueued(fresh, useIt[language]);
		expect(lost.outcome).toMatchObject({ kind: 'done', ok: false });
		expect(manager.sessions()).toEqual([{ note: 'a.md', language }]);
	});

	it('gives a new session, not the ending one, to a block that comes as the idle end starts', async () => {
		const clock = new FakeScheduler();
		const { manager } = setup({ clock });
		const old = await manager.sessionFor('a.md', language);
		clock.advance(30 * 60 * 1000);
		const next = await manager.sessionFor('a.md', language);
		expect(next).not.toBe(old);
		expect(next.session.state).toBe('idle');
		expect(old.session.state).toBe('ended');
		expect((await runQueued(next, declare[language])).outcome).toMatchObject({
			kind: 'done',
			ok: true,
		});
	});

	it('gives a new session to a block that comes while the note is being stopped', async () => {
		const { manager } = setup();
		const old = await manager.sessionFor('a.md', language);
		const stopping = manager.stopNote('a.md');
		const next = await manager.sessionFor('a.md', language);
		await stopping;
		expect(next).not.toBe(old);
		expect(next.session.state).toBe('idle');
		expect(manager.sessions()).toEqual([{ note: 'a.md', language }]);
	});

	it('restart starts a session when there was none', async () => {
		const { manager } = setup();
		const fresh = await manager.restart('a.md', language);
		expect(fresh.session.state).toBe('idle');
	});

	it('stops only the sessions of one note', async () => {
		const { manager, ended } = setup();
		const mine = await manager.sessionFor('a.md', language);
		const other = await manager.sessionFor('b.md', language);
		await manager.stopNote('a.md');
		expect(mine.session.state).toBe('ended');
		expect(other.session.state).toBe('idle');
		expect(manager.sessions()).toEqual([{ note: 'b.md', language }]);
		expect(ended).toEqual([`a.md:${language}:stopped`]);
	});

	it('stops the session of one language of a note and leaves the other language', async () => {
		const { manager, ended } = setup();
		const otherLanguage = language === 'python' ? 'java' : 'python';
		const mine = await manager.sessionFor('a.md', language);
		const other = await manager.sessionFor('a.md', otherLanguage);
		await manager.stopSession('a.md', language);
		expect(mine.session.state).toBe('ended');
		expect(other.session.state).toBe('idle');
		expect(manager.sessions()).toEqual([{ note: 'a.md', language: otherLanguage }]);
		expect(ended).toEqual([`a.md:${language}:stopped`]);
	});

	it('stops nothing for a language that has no session', async () => {
		const { manager } = setup();
		const mine = await manager.sessionFor('a.md', language);
		await manager.stopSession('a.md', 'go');
		await manager.stopSession('b.md', language);
		expect(mine.session.state).toBe('idle');
	});

	it('stops every session, and leaves no process and no folder', async () => {
		const before = readdirSync(tempRoot);
		const { manager } = setup();
		const sessions = await Promise.all([
			manager.sessionFor('a.md', language),
			manager.sessionFor('b.md', language),
		]);
		const pids = sessions.map((managed) => managed.session.pid ?? 0);
		await manager.stopAll();
		expect(pids.map((pid) => isAlive(pid))).toEqual([false, false]);
		expect(manager.sessions()).toEqual([]);
		expect(readdirSync(tempRoot)).toEqual(before);
	});

	it('replaces a session whose driver was killed from outside', async () => {
		const { manager, ended } = setup();
		const dead = await manager.sessionFor('a.md', language);
		await runQueued(dead, declare[language]);
		process.kill(dead.session.pid ?? 0, 'SIGKILL');
		await dead.session.ended;
		expect(ended).toEqual([`a.md:${language}:died`]);
		const fresh = await manager.sessionFor('a.md', language);
		expect(fresh).not.toBe(dead);
		expect((await runQueued(fresh, useIt[language])).outcome).toMatchObject({ ok: false });
	});

	it('ends a session that was not used for 30 minutes', async () => {
		const clock = new FakeScheduler();
		const { manager, ended } = setup({ clock });
		const managed = await manager.sessionFor('a.md', language);
		clock.advance(30 * 60 * 1000 - 1);
		expect(managed.session.state).toBe('idle');
		clock.advance(1);
		await managed.session.ended;
		expect(ended).toEqual([`a.md:${language}:idle`]);
		expect(manager.sessions()).toEqual([]);
	});

	it('counts the 30 minutes from the end of the last block', async () => {
		const clock = new FakeScheduler();
		const { manager } = setup({ clock });
		const managed = await manager.sessionFor('a.md', language);
		clock.advance(20 * 60 * 1000);
		await runQueued(managed, declare[language]);
		clock.advance(29 * 60 * 1000);
		expect(managed.session.state).toBe('idle');
		clock.advance(60 * 1000);
		await managed.session.ended;
		expect(managed.session.state).toBe('ended');
	});

	it('never ends a session while a block runs', async () => {
		const clock = new FakeScheduler();
		const { manager } = setup({ clock });
		const managed = await manager.sessionFor('a.md', language);
		const asking = managed.queue.enqueue({
			id: 'asking',
			code: language === 'python' ? 'input()' : 'new Scanner(System.in).nextLine()',
			onEvent: () => undefined,
		});
		clock.advance(24 * 60 * 60 * 1000);
		expect(managed.session.state).toBe('running');
		managed.session.sendInput('done');
		await asking.outcome;
		expect(clock.pending()).toBe(1);
	});
});

describe('session manager: refusals', () => {
	it('refuses a language that runs standalone', async () => {
		const { manager } = setup({
			languages: [{ key: 'go', command: 'go run {file}', extension: 'go' }],
		});
		const error = await manager.sessionFor('a.md', 'go').catch((reason: unknown) => reason);
		expect(error).toBeInstanceOf(SessionStartError);
		expect(error).toMatchObject({ reason: 'unsupported' });
	});

	it('refuses a language that is not in the language map', async () => {
		const { manager } = setup({ languages: [python()] });
		const error = await manager.sessionFor('a.md', 'java').catch((reason: unknown) => reason);
		expect(error).toMatchObject({ reason: 'unsupported' });
	});

	it('refuses Java that is too old, with the message of the Java check, and starts nothing', async () => {
		const before = readdirSync(tempRoot);
		const { manager } = setup({
			checkJava: () => Promise.resolve({ status: 'tooOld', major: 8 }),
		});
		const error = await manager.sessionFor('a.md', 'java').catch((reason: unknown) => reason);
		expect(error).toMatchObject({
			reason: 'requirements',
			message:
				'Tinker needs Java 11 or newer. This computer has Java 8. Change the Java command in Tinker settings.',
		});
		expect(readdirSync(tempRoot)).toEqual(before);
		expect(manager.sessions()).toEqual([]);
	});

	it('refuses Java that has no compiler', async () => {
		const { manager } = setup({
			checkJava: () =>
				Promise.resolve({ status: 'noCompiler', missingModules: ['jdk.jshell'] }),
		});
		const error = await manager.sessionFor('a.md', 'java').catch((reason: unknown) => reason);
		expect((error as Error).message).toContain('jdk.jshell');
	});

	it('refuses Python that is too old, and says what it found and what it needs', async () => {
		const { manager } = setup({
			checkPython: () => Promise.resolve({ status: 'tooOld', major: 3, minor: 8 }),
		});
		const error = await manager.sessionFor('a.md', 'python').catch((reason: unknown) => reason);
		expect(error).toMatchObject({
			reason: 'requirements',
			message:
				'Tinker needs Python 3.10 or newer. This computer has Python 3.8. Change the Python command in Tinker settings.',
		});
	});

	it('gives the real checks the command of the language entry', async () => {
		const commands: string[] = [];
		const { manager } = setup({
			checkPython: (command) => {
				commands.push(command);
				return Promise.resolve({ status: 'tooOld', major: 3, minor: 8 });
			},
		});
		await manager.sessionFor('a.md', 'python').catch(() => undefined);
		expect(commands).toEqual([`${pythonCommand()} {file}`]);
	});

	it('names a missing command with the real check, and starts nothing', async () => {
		const before = readdirSync(tempRoot);
		const { manager } = setup({
			languages: [
				{ key: 'python', command: 'tinker-no-python {file}', extension: 'py' },
				{ key: 'java', command: 'tinker-no-java {file}', extension: 'java' },
			],
		});
		for (const language of ['python', 'java'] as const) {
			const error = await manager
				.sessionFor('a.md', language)
				.catch((reason: unknown) => reason);
			expect(error).toMatchObject({ reason: 'requirements' });
			expect((error as Error).message).toContain(`tinker-no-${language}`);
		}
		expect(readdirSync(tempRoot)).toEqual(before);
	});

	it('checks a command once while it is fine', async () => {
		let calls = 0;
		const { manager } = setup({
			checkPython: () => {
				calls += 1;
				return Promise.resolve({ status: 'ok', path: 'p', major: 3, minor: 13 });
			},
		});
		await manager.sessionFor('a.md', 'python');
		await manager.sessionFor('b.md', 'python');
		expect(calls).toBe(1);
	});

	it('checks again after a failure, so installing Python helps without a restart', async () => {
		const answers: PythonCheckResult[] = [
			{ status: 'missing', command: 'python3 {file}' },
			{ status: 'ok', path: pythonCommand(), major: 3, minor: 13 },
		];
		const { manager } = setup({
			checkPython: () =>
				Promise.resolve(answers.shift() ?? { status: 'missing', command: '' }),
		});
		await expect(manager.sessionFor('a.md', 'python')).rejects.toBeInstanceOf(
			SessionStartError,
		);
		expect((await manager.sessionFor('a.md', 'python')).session.state).toBe('idle');
	});
});

describe('session manager: ending at once', () => {
	it('refuses a block the moment stopAll is called, before anything is awaited', async () => {
		const { manager } = setup();
		const managed = await manager.sessionFor('a.md', 'python');
		const stopping = manager.stopAll();
		const late = managed.queue.enqueue({ id: 'late', code: 'x = 1', onEvent: () => undefined });
		expect(await late.outcome).toEqual({ kind: 'rejected', reason: 'stopping' });
		await stopping;
		expect(managed.session.state).toBe('ended');
	});

	it('ends the sessions of closed notes that are idle, and keeps the rest', async () => {
		const { manager, ended } = setup();
		const idle = await manager.sessionFor('closed.md', 'python');
		const open = await manager.sessionFor('open.md', 'python');
		const busy = await manager.sessionFor('busy.md', 'python');
		busy.queue.enqueue({
			id: 'wait',
			code: 'import time; time.sleep(30)',
			onEvent: () => undefined,
		});
		await manager.stopIdleOutside(new Set(['open.md']));
		expect(idle.session.state).toBe('ended');
		expect(open.session.state).toBe('idle');
		expect(busy.session.state).not.toBe('ended');
		expect(ended).toEqual(['closed.md:python:stopped']);
	});
});

describe('session manager: a session that is starting', () => {
	/** A Python check that answers when the test lets it. */
	function slowStart() {
		let release: () => void = () => undefined;
		const gate = new Promise<void>((resolve) => (release = resolve));
		const checkPython = async (): Promise<PythonCheckResult> => {
			await gate;
			return { status: 'ok', path: pythonCommand(), major: 3, minor: 13 };
		};
		return { checkPython, release };
	}

	it('lists the session while it starts', async () => {
		const { checkPython, release } = slowStart();
		const { manager } = setup({ checkPython });
		const pending = manager.sessionFor('a.md', 'python');
		expect(manager.sessions()).toEqual([{ note: 'a.md', language: 'python' }]);
		release();
		await pending;
		expect(manager.sessions()).toEqual([{ note: 'a.md', language: 'python' }]);
	});

	it('drops the start of a block that gave up, before any driver runs', async () => {
		const { checkPython, release } = slowStart();
		const { manager, ended } = setup({ checkPython });
		const pending = manager.sessionFor('a.md', 'python').catch((error: unknown) => error);
		manager.cancelStart('a.md', 'python');
		release();
		expect(await pending).toMatchObject({ reason: 'other' });
		expect(manager.sessions()).toEqual([]);
		expect(ended).toEqual([]);
	});

	it('kills a driver that is still starting when the block gave up', async () => {
		const pidFile = join(tempRoot, 'slow-driver.pid');
		const script = `require('node:fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setInterval(() => undefined, 1000)`;
		const { manager, ended } = setup({
			languages: [
				{
					key: 'python',
					command: `${process.execPath} -e ${JSON.stringify(script)} {file}`,
					extension: 'py',
				},
			],
			checkPython: () =>
				Promise.resolve({ status: 'ok', path: pythonCommand(), major: 3, minor: 13 }),
		});
		const pending = manager.sessionFor('a.md', 'python').catch((error: unknown) => error);
		let pid = 0;
		for (let turn = 0; turn < 200 && pid === 0; turn++) {
			await new Promise((resolve) => setTimeout(resolve, 25));
			pid = Number(existsSync(pidFile) ? readFileSync(pidFile, 'utf8') : 0);
		}
		expect(isAlive(pid)).toBe(true);
		manager.cancelStart('a.md', 'python');
		expect(await pending).toMatchObject({ reason: 'other' });
		await new Promise((resolve) => setTimeout(resolve, 100));
		expect(isAlive(pid)).toBe(false);
		expect(manager.sessions()).toEqual([]);
		expect(ended).toEqual([]);
	});

	it('keeps the start going while another block still waits for it', async () => {
		const { checkPython, release } = slowStart();
		const { manager, ended } = setup({ checkPython });
		const first = manager.sessionFor('a.md', 'python');
		const second = manager.sessionFor('a.md', 'python');
		manager.cancelStart('a.md', 'python');
		release();
		const managed = await second;
		expect(await first).toBe(managed);
		await new Promise((resolve) => setTimeout(resolve, 200));
		expect(managed.session.state).toBe('idle');
		expect(manager.sessions()).toEqual([{ note: 'a.md', language: 'python' }]);
		expect(ended).toEqual([]);
		const run = await runQueued(managed, 'x = 41\nx + 1');
		expect(plainValues(run.events)).toEqual(['42']);
	});

	it('gives a working session to a block that runs again at once after giving up', async () => {
		const { checkPython, release } = slowStart();
		const { manager } = setup({ checkPython });
		const first = manager.sessionFor('a.md', 'python').catch((error: unknown) => error);
		manager.cancelStart('a.md', 'python');
		const second = manager.sessionFor('a.md', 'python');
		release();
		expect(await first).toMatchObject({ reason: 'other' });
		const managed = await second;
		const run = await runQueued(managed, 'x = 41\nx + 1');
		expect(plainValues(run.events)).toEqual(['42']);
	});

	it('leaves a session alone when its start was not given up on', async () => {
		const { manager } = setup();
		const managed = await manager.sessionFor('a.md', 'python');
		manager.cancelStart('a.md', 'python');
		manager.cancelStart('b.md', 'python');
		expect(managed.session.state).toBe('idle');
	});

	it('gives a new session to a block that comes after the start was given up on', async () => {
		const { checkPython, release } = slowStart();
		const { manager } = setup({ checkPython });
		const first = manager.sessionFor('a.md', 'python').catch((error: unknown) => error);
		manager.cancelStart('a.md', 'python');
		release();
		await first;
		const next = await manager.sessionFor('a.md', 'python');
		expect(next.session.state).toBe('idle');
		expect(manager.sessions()).toEqual([{ note: 'a.md', language: 'python' }]);
	});

	it('stops the session of a note that is still starting', async () => {
		const { checkPython, release } = slowStart();
		const { manager } = setup({ checkPython });
		const pending = manager.sessionFor('a.md', 'python');
		const stopping = manager.stopNote('a.md');
		release();
		await stopping;
		expect((await pending).session.state).toBe('ended');
		expect(manager.sessions()).toEqual([]);
	});
});

describe('the command of the language entry', () => {
	it('puts its leading arguments before the driver file', async () => {
		const { manager } = setup({
			languages: [
				{ key: 'python', command: `${pythonCommand()} -O {file}`, extension: 'py' },
			],
		});
		const managed = await manager.sessionFor('a.md', 'python');
		const run = await runQueued(managed, 'import sys\nsys.flags.optimize');
		expect(plainValues(run.events)).toEqual(['1']);
	});

	it('keeps leading arguments in front of {file} even when it is not last', async () => {
		const { manager } = setup({
			languages: [
				{ key: 'python', command: `${pythonCommand()} -O {file} -B`, extension: 'py' },
			],
		});
		const managed = await manager.sessionFor('a.md', 'python');
		const run = await runQueued(managed, 'import sys\nsys.flags.optimize');
		expect(plainValues(run.events)).toEqual(['1']);
	});
});
