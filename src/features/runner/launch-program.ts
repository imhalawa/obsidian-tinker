import { spawn } from 'node:child_process';
import { setTimeout } from 'node:timers';
import { existsSync } from 'node:fs';
import { StringDecoder } from 'node:string_decoder';
import type { Invocation } from '../language-map';
import { killLeftovers, killTree } from './kill-tree';
import type { RunHandle, RunListeners, RunResult } from './run-types';

const settleGraceMilliseconds = 300;

export interface LaunchRequest {
	invocation: Invocation;
	/** Folder the program runs in. */
	workingDirectory: string;
	/** Extra environment variables, on top of the plugin's own. */
	env?: Record<string, string>;
	listeners: RunListeners;
	/** Called once, when the result is ready. The caller removes what it made for the run. */
	onFinished?: () => void;
	/** Only for tests. It defaults to the host platform. */
	platform?: NodeJS.Platform;
}

/** What a started program offers. The caller adds the folder it made, if any. */
export type ProgramHandle = Omit<RunHandle, 'workDirectory'> & {
	/** The process id, or undefined when the program never started. */
	readonly pid: number | undefined;
};

function failedToStart(
	reason: 'invalid-command' | 'working-directory-missing' | 'other',
	message: string,
	program: string,
): RunResult {
	return { kind: 'failed-to-start', reason, message, program };
}

/** A handle for a program that never started. */
export function inertProgram(outcome: RunResult): ProgramHandle {
	return {
		pid: undefined,
		result: Promise.resolve(outcome),
		writeInput: () => undefined,
		closeInput: () => undefined,
		stop: () => Promise.resolve(),
	};
}

/**
 * Starts a program with an argument array and no shell, and watches it until it is gone.
 * macOS and Linux: the program leads its own process group, so Stop reaches what it started.
 * Windows: `taskkill /T` walks the tree.
 */
export function launchProgram(request: LaunchRequest): ProgramHandle {
	const { invocation, listeners } = request;
	const platform = request.platform ?? process.platform;
	const startedAt = Date.now();
	let child;
	try {
		child = spawn(invocation.program, invocation.args, {
			cwd: request.workingDirectory,
			env: { ...process.env, ...request.env },
			stdio: ['pipe', 'pipe', 'pipe'],
			detached: platform !== 'win32',
			windowsHide: true,
		});
	} catch (error) {
		request.onFinished?.();
		const message = error instanceof Error ? error.message : String(error);
		return inertProgram(failedToStart('other', message, invocation.program));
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
		request.onFinished?.();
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
		pid: child.pid,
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
