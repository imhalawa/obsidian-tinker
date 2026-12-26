import { spawn } from 'node:child_process';
import { setTimeout, clearTimeout } from 'node:timers';
import { killLeftovers, killTree } from '../runner/kill-tree';

const defaultTimeoutMilliseconds = 30_000;
const outputLimitBytes = 256 * 1024;
const settleGraceMilliseconds = 300;

export interface NodeExecOptions {
	/** How long the program may run before its whole process tree is killed. */
	timeoutMilliseconds?: number;
}

/**
 * Runs a program with an argument array and no shell. Resolves stdout then stderr as one text.
 * On timeout it kills the program and everything it started, then rejects.
 */
export function nodeExec(
	program: string,
	args: string[],
	options: NodeExecOptions = {},
): Promise<string> {
	const timeoutMilliseconds = options.timeoutMilliseconds ?? defaultTimeoutMilliseconds;
	return new Promise((resolve, reject) => {
		let settled = false;
		const settle = (action: () => void) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			action();
		};
		const child = spawn(program, args, {
			stdio: ['ignore', 'pipe', 'pipe'],
			detached: process.platform !== 'win32',
			windowsHide: true,
			shell: false,
		});
		const chunks: Record<'stdout' | 'stderr', Buffer[]> = { stdout: [], stderr: [] };
		let kept = 0;
		for (const stream of ['stdout', 'stderr'] as const) {
			child[stream].on('data', (chunk: Buffer) => {
				const room = outputLimitBytes - kept;
				if (room <= 0) return;
				const part = chunk.length > room ? chunk.subarray(0, room) : chunk;
				kept += part.length;
				chunks[stream].push(part);
			});
		}
		let timedOut = false;
		const timer = setTimeout(() => {
			timedOut = true;
			void killTree(child).finally(() => {
				killLeftovers(child);
				settle(() =>
					reject(new Error(`${program} timed out after ${timeoutMilliseconds} ms`)),
				);
			});
		}, timeoutMilliseconds);
		child.once('error', (error) => {
			killLeftovers(child);
			settle(() => reject(new Error(error.message, { cause: error })));
		});
		child.once('exit', (code, signal) => {
			// Whatever the program left behind may hold the pipes open: kill it, then give the
			// pipes a moment to hand over what is left instead of waiting for the timeout.
			killLeftovers(child);
			const finish = () => {
				if (timedOut) return;
				settle(() => {
					if (code === 0) {
						resolve(
							`${Buffer.concat(chunks.stdout).toString('utf8')}\n${Buffer.concat(chunks.stderr).toString('utf8')}`,
						);
					} else {
						const how = signal ? `signal ${signal}` : `code ${code}`;
						const detail = Buffer.concat(chunks.stderr).toString('utf8').trim();
						reject(
							new Error(
								`${program} exited with ${how}${detail ? `: ${detail}` : ''}`,
							),
						);
					}
				});
			};
			child.once('close', finish);
			setTimeout(finish, settleGraceMilliseconds);
		});
	});
}
