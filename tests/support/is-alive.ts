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

/** The ids of the processes still running in a process group. Always empty on Windows, which has no groups. A zombie counts as gone. */
export function livingInGroup(groupId: number): number[] {
	if (process.platform === 'win32') return [];
	let listing = '';
	try {
		listing = execFileSync('ps', ['-o', 'pid=,stat=', '-g', String(groupId)], {
			encoding: 'utf8',
		});
	} catch {
		// ps exits with an error when the group has no process at all.
		return [];
	}
	return listing
		.split('\n')
		.map((line) => line.trim().split(/\s+/))
		.flatMap(([pid, state]) => (pid && state && !state.startsWith('Z') ? [Number(pid)] : []));
}
