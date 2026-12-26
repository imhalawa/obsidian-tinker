import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { findOnPath } from '../../src/features/language-map';
import { startRun } from '../../src/features/runner';
import { SavedOutputStore } from '../../src/features/saved-output';
import { createNodeScheduler, createSessionManager } from '../../src/features/session';
import {
	createSessionRunner,
	endSessionsInside,
	runsInSession,
	SessionRegistry,
} from '../../src/features/sessions';
import { parseSettings } from '../../src/features/settings';
import { isAlive } from '../support/is-alive';

/**
 * These tests run real Java processes through the same parts the plugin uses: the registry, the
 * session runner and the session manager. They need a JDK 11 or newer on the PATH. CI installs it.
 * Without a JDK on a machine the tests are skipped, and the report says so. In CI a missing JDK
 * fails the build.
 */
const hasJava =
	findOnPath('java', {
		pathVariable: process.env['PATH'] ?? '',
		platform: process.platform,
		isFile: existsSync,
	}) !== null;
const inCi = process.env['CI'] !== undefined;

let tempRoot = '';
beforeAll(async () => {
	tempRoot = await mkdtemp(join(tmpdir(), 'tinker-java-session-'));
});
afterAll(async () => {
	await rm(tempRoot, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

function build(shareJavaDefinitions = true) {
	const settings = { ...parseSettings(null, process.platform), shareJavaDefinitions };
	const scheduler = createNodeScheduler();
	const runner = createSessionRunner({ manager: () => manager, scheduler });
	const manager = createSessionManager({
		languages: () => settings.languages,
		workingDirectory: () => tempRoot,
		scheduler,
		listener: runner.listener,
		tempRoot,
	});
	const registry = new SessionRegistry({
		getSettings: () => settings,
		tempRoot,
		workingDirectory: () => tempRoot,
		store: new SavedOutputStore(),
		persist: () => undefined,
		openPaths: () => new Set(['one.md', 'two.md', 'three.md']),
		now: () => Date.now(),
		scheduler,
		start: startRun,
		shared: {
			accepts: (key, code) => runsInSession(key, code, settings.shareJavaDefinitions),
			start: runner.start,
			endSessionsInside: (path) => endSessionsInside(manager, path),
			endIdleSessionsOutside: (open) => void manager.stopIdleOutside(open),
		},
	});
	return { manager, registry };
}

const open: ReturnType<typeof build>[] = [];
afterEach(async () => {
	for (const { manager, registry } of open.splice(0)) {
		await registry.disposeAll();
		await manager.stopAll();
	}
});
const start = (share = true) => {
	const built = build(share);
	open.push(built);
	return built;
};

async function until(condition: () => boolean, milliseconds = 20000): Promise<void> {
	const deadline = Date.now() + milliseconds;
	while (!condition()) {
		if (Date.now() > deadline) throw new Error('timed out waiting for the block');
		await new Promise((resolve) => setTimeout(resolve, 25));
	}
}

const texts = (session: { log: { lines(): { stream: string; text: string }[] } }, stream: string) =>
	session.log
		.lines()
		.filter((line) => line.stream === stream)
		.map((line) => line.text);

const deadlock = [
	'Object a = new Object();',
	'Object b = new Object(); var bothHold = new CountDownLatch(2);',
	'void meet() { bothHold.countDown(); try { bothHold.await(); } catch (InterruptedException e) {} }',
	'var first = new Thread(() -> { synchronized (a) { meet(); synchronized (b) {} } });',
	'var second = new Thread(() -> { synchronized (b) { meet(); synchronized (a) {} } });',
	'first.start();',
	'second.start();',
	'System.out.println("started");',
	'first.join();',
	'second.join();',
].join('\n');

describe('Java for the session tests', () => {
	it.runIf(inCi)('is on the PATH in CI, so the tests below run', () => {
		expect(hasJava, 'CI needs a JDK 11 or newer on the PATH').toBe(true);
	});
});

describe.skipIf(!hasJava)('Java blocks in one session', () => {
	it('shares a record and a method between two blocks, and forgets them after a restart', async () => {
		const { registry, manager } = start();
		registry.run(
			'one.md',
			0,
			'java',
			'record Point(int x, int y) {}\nint twice(int n) { return n * 2; }\nint kept = 5;',
		);
		const first = registry.sessionFor('one.md', 0, '');
		await first.settled();
		expect(first.state).toMatchObject({ kind: 'finished', runNumber: 1 });

		const second = registry.sessionFor('one.md', 1, '');
		registry.run('one.md', 1, 'java', 'var p = new Point(3, 4);\ntwice(p.x() + p.y()) + kept');
		await second.settled();
		expect(texts(second, 'stdout')).toEqual(['19']);
		expect(second.state).toMatchObject({ kind: 'finished', runNumber: 2 });

		await manager.restart('one.md', 'java');
		const third = registry.sessionFor('one.md', 2, '');
		registry.run('one.md', 2, 'java', 'kept');
		await third.settled();
		expect(third.state).toMatchObject({ kind: 'failed', runNumber: 1 });
		expect(texts(third, 'stderr').join('\n')).toContain('kept');
	}, 90000);

	it('interrupts a deadlock and keeps the variables of the session', async () => {
		const { registry } = start();
		registry.run('two.md', 0, 'java', 'int survivor = 7;');
		await registry.sessionFor('two.md', 0, '').settled();

		registry.run('two.md', 1, 'java', deadlock);
		const stuck = registry.sessionFor('two.md', 1, '');
		await until(() => texts(stuck, 'stdout').includes('started'));
		expect(registry.canInterrupt('two.md', 1)).toBe(true);
		registry.interrupt('two.md', 1);
		await stuck.settled();
		expect(stuck.state).toMatchObject({ kind: 'interrupted', runNumber: 2 });

		registry.run('two.md', 2, 'java', 'survivor');
		const after = registry.sessionFor('two.md', 2, '');
		await after.settled();
		expect(texts(after, 'stdout')).toEqual(['7']);
		expect(after.state).toMatchObject({ kind: 'finished', runNumber: 3 });
	}, 90000);

	it('makes a block wait for the block before it', async () => {
		const { registry } = start();
		registry.run('two.md', 0, 'java', 'Thread.sleep(1500); System.out.println("first");');
		const first = registry.sessionFor('two.md', 0, '');
		registry.run('two.md', 1, 'java', 'System.out.println("second");');
		const second = registry.sessionFor('two.md', 1, '');
		await until(() => second.state.kind === 'waiting');
		await second.settled();
		expect(first.state).toMatchObject({ kind: 'finished', runNumber: 1 });
		expect(second.state).toMatchObject({ kind: 'finished', runNumber: 2 });
	}, 90000);

	it('answers a block that asks for input', async () => {
		const { registry } = start();
		registry.run(
			'one.md',
			0,
			'java',
			'var name = new Scanner(System.in).nextLine();\nSystem.out.println("hi " + name);',
		);
		const asking = registry.sessionFor('one.md', 0, '');
		await until(() => asking.state.kind === 'running' && asking.state.waitingForInput);
		asking.sendInput('Ada');
		await asking.settled();
		expect(texts(asking, 'stdout')).toEqual(['hi Ada']);
	}, 90000);

	it('stops the whole session and leaves no Java process', async () => {
		const { registry, manager } = start();
		registry.run(
			'three.md',
			0,
			'java',
			'int lost = 1;\nSystem.out.println("started");\nThread.sleep(60000);',
		);
		const sleeping = registry.sessionFor('three.md', 0, '');
		await until(() => texts(sleeping, 'stdout').includes('started'));
		const managed = await manager.sessionFor('three.md', 'java');
		const pid = managed.session.pid ?? 0;
		expect(isAlive(pid)).toBe(true);
		registry.stop('three.md', 0);
		await sleeping.settled();
		expect(sleeping.state).toMatchObject({ kind: 'stopped', variablesLost: true });
		await managed.session.ended;
		expect(isAlive(pid)).toBe(false);
		expect(manager.sessions()).toEqual([]);
	}, 90000);

	it('runs on its own, as before, when sharing is off', async () => {
		const { registry, manager } = start(false);
		const code =
			'public class Hi { public static void main(String[] a) { System.out.println("hi"); } }';
		registry.run('one.md', 0, 'java', code);
		const alone = registry.sessionFor('one.md', 0, code);
		await alone.settled();
		expect(texts(alone, 'stdout')).toEqual(['hi']);
		expect(alone.state).toMatchObject({ kind: 'finished', exitCode: 0 });
		expect(alone.state).not.toHaveProperty('runNumber');
		expect(manager.sessions()).toEqual([]);
	}, 90000);
});
