import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

function processState(pid: number): string | null {
	try {
		return readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1]?.charAt(0) ?? null;
	} catch {
		// No /proc here: ask ps.
	}
	try {
		return execFileSync('ps', ['-o', 'stat=', '-p', String(pid)], { encoding: 'utf8' })
			.trim()
			.charAt(0);
	} catch {
		return null;
	}
}

/** True when the process runs. A zombie that nobody reaped counts as gone. */
export function isAlive(pid: number): boolean {
	try {
		process.kill(pid, 0);
	} catch (error) {
		return error instanceof Error && 'code' in error && error.code === 'EPERM';
	}
	if (process.platform === 'win32') return true;
	const state = processState(pid);
	return state !== null && state !== '' && state !== 'Z';
}
