import { spawn, type ChildProcess } from 'node:child_process';

/**
 * Kills a process and everything it started.
 * macOS and Linux: the child leads its own process group, so one signal reaches all of it.
 * Windows: `taskkill /T` walks the tree.
 */
export function killTree(
	child: ChildProcess,
	platform: NodeJS.Platform = process.platform,
): Promise<void> {
	const pid = child.pid;
	if (pid === undefined) return Promise.resolve();
	if (platform === 'win32') {
		return new Promise((resolve) => {
			const killer = spawn('taskkill', ['/pid', String(pid), '/T', '/F'], {
				stdio: 'ignore',
				windowsHide: true,
			});
			killer.once('error', () => resolve());
			killer.once('close', () => resolve());
		});
	}
	try {
		process.kill(-pid, 'SIGKILL');
	} catch {
		// The group is already gone.
	}
	return Promise.resolve();
}
