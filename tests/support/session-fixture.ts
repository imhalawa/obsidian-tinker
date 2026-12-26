import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll } from 'vitest';
import { startSessionProcess } from '../../src/features/session';
import type { DriverSession, SessionLanguage, SessionNotice } from '../../src/features/session';
import { javaCommand } from './java-driver';
import { pythonCommand } from './python-driver';

export const programFor = (language: SessionLanguage): string =>
	language === 'python' ? pythonCommand() : javaCommand;

/**
 * Call once in a test file. Returns a function that starts a real session in a scratch folder.
 * Every session it started is stopped after each test, and the folder is removed at the end.
 */
export function useSessions() {
	let tempRoot = '';
	const started: DriverSession[] = [];
	beforeAll(async () => {
		tempRoot = await mkdtemp(join(tmpdir(), 'tinker-session-test-'));
	});
	afterEach(async () => {
		await Promise.all(started.splice(0).map((session) => session.stop()));
	});
	afterAll(async () => {
		await rm(tempRoot, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
	});
	return async (language: SessionLanguage) => {
		const notices: SessionNotice[] = [];
		const session = await startSessionProcess({
			language,
			program: programFor(language),
			workingDirectory: tempRoot,
			tempRoot,
			listener: { onNotice: (notice) => notices.push(notice) },
		});
		started.push(session);
		return { session, notices };
	};
}
