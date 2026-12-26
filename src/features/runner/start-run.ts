import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { isFileExtension } from '../../text';
import { buildInvocation } from '../language-map';
import { inertProgram, launchProgram } from './launch-program';
import type { RunHandle, RunListeners, RunRequest, RunResult } from './run-types';

function failedToStart(
	reason: 'invalid-command' | 'working-directory-missing' | 'other',
	message: string,
	program: string,
): RunResult {
	return { kind: 'failed-to-start', reason, message, program };
}

/**
 * Starts a program for one block. It never uses a shell and never reads anything from the note except the code.
 * `platform` is only for tests. It defaults to the host platform.
 */
export function startRun(
	request: RunRequest,
	listeners: RunListeners,
	platform: NodeJS.Platform = process.platform,
): RunHandle {
	let workDirectory = '';
	const removeWorkDirectory = () => {
		if (workDirectory === '') return;
		// Not awaited, so a locked file on Windows never blocks the window. Retries wait for the handle.
		void rm(workDirectory, {
			recursive: true,
			force: true,
			maxRetries: 5,
			retryDelay: 100,
		}).catch(() => undefined);
	};
	const programName = request.entry.command;
	const filePath = (): string => join(workDirectory, `block.${request.entry.extension}`);
	if (!isFileExtension(request.entry.extension)) {
		return inertHandle(
			workDirectory,
			failedToStart(
				'invalid-command',
				`The file extension "${request.entry.extension}" is not valid`,
				programName,
			),
		);
	}
	try {
		const tempRoot = resolve(request.tempRoot);
		mkdirSync(tempRoot, { recursive: true });
		workDirectory = mkdtempSync(join(tempRoot, 'tinker-'));
		writeFileSync(filePath(), request.code);
	} catch (error) {
		removeWorkDirectory();
		const message = error instanceof Error ? error.message : String(error);
		return inertHandle(workDirectory, failedToStart('other', message, programName));
	}

	let invocation;
	try {
		invocation = buildInvocation(request.entry, filePath());
	} catch (error) {
		removeWorkDirectory();
		const message = error instanceof Error ? error.message : String(error);
		return inertHandle(
			workDirectory,
			failedToStart('invalid-command', message, request.entry.command),
		);
	}

	const handle = launchProgram({
		invocation,
		workingDirectory: request.workingDirectory,
		env: request.entry.env,
		listeners,
		onFinished: removeWorkDirectory,
		platform,
	});
	return { workDirectory, ...handle };
}

function inertHandle(workDirectory: string, outcome: RunResult): RunHandle {
	return { workDirectory, ...inertProgram(outcome) };
}
