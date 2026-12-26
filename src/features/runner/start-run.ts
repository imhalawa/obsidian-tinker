import { spawn } from 'node:child_process';
import { setTimeout } from 'node:timers';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { isFileExtension, javaPackageFolders } from '../../text';
import { buildInvocation } from '../language-map';
import { killLeftovers, killTree } from './kill-tree';
import type { RunHandle, RunListeners, RunRequest, RunResult } from './run-types';

const settleGraceMilliseconds = 300;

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
	// Java 22 and newer refuse a file whose folder does not match its package line.
	let folders = request.entry.extension === 'java' ? javaPackageFolders(request.code) : [];
	const filePath = (): string =>
		join(workDirectory, ...folders, `block.${request.entry.extension}`);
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
		try {
			mkdirSync(join(workDirectory, ...folders), { recursive: true });
		} catch {
			// A name the system cannot use as a folder: run the file where it is, as before.
			folders = [];
		}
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

	const startedAt = Date.now();
	let child;
	try {
		child = spawn(invocation.program, invocation.args, {
			cwd: request.workingDirectory,
			env: { ...process.env, ...request.entry.env },
			stdio: ['pipe', 'pipe', 'pipe'],
			detached: platform !== 'win32',
			windowsHide: true,
		});
	} catch (error) {
		removeWorkDirectory();
		const message = error instanceof Error ? error.message : String(error);
		return inertHandle(workDirectory, failedToStart('other', message, invocation.program));
	}

	let stopRequested = false;
	let stopping: Promise<boolean> | undefined;
	let finished = false;
	let resolveResult: (result: RunResult) => void = () => undefined;
	const result = new Promise<RunResult>((resolve) => (resolveResult = resolve));

	const finish = (outcome: RunResult) => {
		if (finished) return;
		finished = true;
		resolveResult(outcome);
		removeWorkDirectory();
	};

	for (const stream of ['stdout', 'stderr'] as const) {
		const decoder = new StringDecoder('utf8');
		child[stream].on('data', (chunk: Buffer) => {
			const text = decoder.write(chunk);
			if (text !== '' && !finished) listeners.onOutput(stream, text);
		});
		child[stream].on('end', () => {
			const rest = decoder.end();
			if (rest !== '' && !finished) listeners.onOutput(stream, rest);
		});
	}
	child.stdin.on('error', () => undefined);

	child.once('error', (error: NodeJS.ErrnoException) => {
		if (child.pid !== undefined) return;
		if (error.code === 'ENOENT' && !existsSync(request.workingDirectory)) {
			finish(
				failedToStart(
					'working-directory-missing',
					`The folder "${request.workingDirectory}" does not exist.`,
					invocation.program,
				),
			);
		} else if (error.code === 'ENOENT') {
			finish({
				kind: 'failed-to-start',
				reason: 'command-not-found',
				program: invocation.program,
				message: `The command "${invocation.program}" was not found. Change it in Settings, Tinker.`,
			});
		} else {
			finish(failedToStart('other', error.message, invocation.program));
		}
	});

	child.once('exit', (exitCode, signal) => {
		const durationMs = Date.now() - startedAt;
		const settle = () => {
			killLeftovers(child, platform);
			// Give the pipes a moment to hand over what is left, now that nothing holds them open.
			const drained = () =>
				void (stopping ?? Promise.resolve(false)).then((killed) => {
					// A Stop that came after the program had already exited on its own keeps the real
					// exit code. Only a kill that really happened, or our own kill signal, counts.
					const wasStopped =
						stopRequested && (signal === 'SIGKILL' || (platform === 'win32' && killed));
					finish(
						wasStopped
							? { kind: 'stopped', durationMs }
							: { kind: 'exited', exitCode, signal, durationMs },
					);
				});
			if (child.stdout.destroyed && child.stderr.destroyed) drained();
			else {
				child.once('close', drained);
				setTimeout(drained, settleGraceMilliseconds);
			}
		};
		let settled = false;
		const once = () => {
			if (settled) return;
			settled = true;
			settle();
		};
		child.once('close', once);
		setTimeout(once, settleGraceMilliseconds);
	});

	return {
		workDirectory,
		result,
		writeInput(text) {
			if (finished || child.stdin.destroyed || !child.stdin.writable) return;
			child.stdin.write(text);
		},
		closeInput() {
			if (finished || child.stdin.destroyed || !child.stdin.writable) return;
			child.stdin.end();
		},
		async stop() {
			if (finished || child.exitCode !== null || child.signalCode !== null) return;
			stopRequested = true;
			// Overlapping Stops share one kill. A failed kill counts as not killed.
			const attempt = (stopping ??= killTree(child, platform).catch(() => false));
			const killed = await attempt;
			// If the program is still alive after a failed kill, let the next Stop try again.
			const alive = child.exitCode === null && child.signalCode === null;
			if (!killed && alive && stopping === attempt) stopping = undefined;
		},
	};
}

function inertHandle(workDirectory: string, outcome: RunResult): RunHandle {
	return {
		workDirectory,
		result: Promise.resolve(outcome),
		writeInput: () => undefined,
		closeInput: () => undefined,
		stop: () => Promise.resolve(),
	};
}
