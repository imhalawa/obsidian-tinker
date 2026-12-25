import { spawn, type ChildProcess } from 'node:child_process';

const taskkillNotFound = 128;

function hasExited(child: ChildProcess): boolean {
	return child.exitCode !== null || child.signalCode !== null;
}

/**
 * Kills a process and everything it started. Does nothing when the process has already
 * exited, because its id may belong to another program by now.
 * macOS and Linux: start the child with `detached: true` so it leads its own process group
 * and one signal reaches all of it. Without that, only the child itself is killed.
 * Windows: `taskkill /T` walks the tree.
 */
export function killTree(
	child: ChildProcess,
	platform: NodeJS.Platform = process.platform,
	spawnKiller: typeof spawn = spawn,
): Promise<void> {
	const pid = child.pid;
	if (pid === undefined || hasExited(child)) return Promise.resolve();
	if (platform === 'win32') {
		return new Promise((resolve) => {
			const killer = spawnKiller('taskkill', ['/pid', String(pid), '/T', '/F'], {
				stdio: 'ignore',
				windowsHide: true,
			});
			killer.once('error', () => {
				child.kill();
				resolve();
			});
			killer.once('close', (code) => {
				if (code !== 0 && code !== taskkillNotFound) child.kill();
				resolve();
			});
		});
	}
	try {
		process.kill(-pid, 'SIGKILL');
	} catch {
		// The child does not lead a group, or the group is gone: kill the child itself.
		child.kill('SIGKILL');
	}
	return Promise.resolve();
}

/**
 * Kills what a process left behind after it exited, such as a background child.
 * Only the process group is signalled, and only on macOS and Linux. Windows has no group to signal,
 * so a child that outlives its parent there is left alone.
 */
export function killLeftovers(
	child: ChildProcess,
	platform: NodeJS.Platform = process.platform,
): void {
	const pid = child.pid;
	if (pid === undefined || platform === 'win32') return;
	try {
		process.kill(-pid, 'SIGKILL');
	} catch {
		// Nothing is left in the group.
	}
}
