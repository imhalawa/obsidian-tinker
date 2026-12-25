import { execFileSync } from 'node:child_process';

/** True when the process runs. A zombie that nobody reaped counts as gone. */
export function isAlive(pid: number): boolean {
	try {
		process.kill(pid, 0);
	} catch {
		return false;
	}
	if (process.platform === 'win32') return true;
	try {
		const state = execFileSync('ps', ['-o', 'stat=', '-p', String(pid)], {
			encoding: 'utf8',
		}).trim();
		return state !== '' && !state.startsWith('Z');
	} catch {
		return false;
	}
}
