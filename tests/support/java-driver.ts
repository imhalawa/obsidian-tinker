import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll } from 'vitest';
import { parseJavaVersion } from '../../src/features/java-help';
import type { FromDriverMessage } from '../../src/features/session';
import { startDriverProcess, type SessionDriver } from './driver-process';

export const javaDriverPath = join(
	import.meta.dirname,
	'..',
	'..',
	'src',
	'features',
	'session',
	'drivers',
	'TinkerShell.java',
);

/** A real Java process running the driver. */
export type JavaDriver = SessionDriver;

/** The `java` command found on the path, on every platform. Java 11 or newer, with a JDK. */
export const javaCommand = 'java';

/** The major version of the `java` command (8 for 1.8, 21 for 21.0.1), or 0 when it cannot be told. */
export function javaMajorVersion(): number {
	const result = spawnSync(javaCommand, ['-version'], { encoding: 'utf8', windowsHide: true });
	return parseJavaVersion(`${result.stderr}\n${result.stdout}`) ?? 0;
}

export function startJavaDriver(sourcePath: string = javaDriverPath): JavaDriver {
	return startDriverProcess(javaCommand, [sourcePath]);
}

/**
 * Call once in a test file. Returns a function that starts a driver and waits
 * for `ready`. Every driver it started is stopped after each test.
 */
export function useJavaDrivers(): () => Promise<JavaDriver> {
	const started: JavaDriver[] = [];
	afterEach(async () => {
		await Promise.all(started.splice(0).map((driver) => driver.stop()));
	});
	return async () => {
		const driver = startJavaDriver();
		started.push(driver);
		await driver.waitFor((message) => message.type === 'ready');
		return driver;
	};
}

/**
 * Call once inside a `describe`. One driver serves all its tests, which saves a
 * start for each. Use it only for tests that do not depend on each other's state.
 */
export function useSharedJavaDriver(): () => JavaDriver {
	let shared: JavaDriver | undefined;
	beforeAll(async () => {
		shared = startJavaDriver();
		await shared.waitFor((message) => message.type === 'ready');
	});
	afterAll(async () => {
		await shared?.stop();
	});
	return () => {
		if (shared === undefined) throw new Error('the shared driver did not start');
		return shared;
	};
}

export const valuesOf = (messages: readonly FromDriverMessage[]) =>
	messages.flatMap((message) => (message.type === 'value' ? [message.bundle] : []));

export const plainValuesOf = (messages: readonly FromDriverMessage[]) =>
	valuesOf(messages).map((bundle) => bundle['text/plain']);

export const doneOf = (messages: readonly FromDriverMessage[]) =>
	messages.flatMap((message) => (message.type === 'done' ? [message] : []));

export const errorsOf = (messages: readonly FromDriverMessage[]) =>
	messages.flatMap((message) => (message.type === 'error' ? [message] : []));

export const typesOf = (messages: readonly FromDriverMessage[]) =>
	messages.map((message) => message.type);

/** All text printed on one stream (or on both), in order. */
export const outOf = (messages: readonly FromDriverMessage[], stream?: 'stdout' | 'stderr') =>
	messages
		.flatMap((message) =>
			message.type === 'out' && (stream === undefined || message.stream === stream)
				? [message.text]
				: [],
		)
		.join('');

/** Starts a block, answers each `need-input` with the next line, and returns what came after the run message. */
export async function runWithInput(
	driver: JavaDriver,
	code: string,
	lines: readonly string[],
): Promise<FromDriverMessage[]> {
	const since = driver.messages.length;
	const id = `input-${String(since)}`;
	driver.send({ type: 'run', id, code });
	let cursor = since;
	for (const text of lines) {
		const asked = await driver.waitFor((message) => message.type === 'need-input', cursor);
		cursor = driver.messages.indexOf(asked) + 1;
		driver.send({ type: 'input', text });
	}
	await driver.waitFor((message) => message.type === 'done' && message.id === id, since);
	return driver.messages.slice(since);
}
