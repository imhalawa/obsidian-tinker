import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { startDriverProcess, type SessionDriver } from './driver-process';

export const driverPath = join(
	import.meta.dirname,
	'..',
	'..',
	'src',
	'features',
	'session',
	'drivers',
	'python-driver.py',
);

/** A real Python process running the driver. */
export type PythonDriver = SessionDriver;

export function pythonCommand(): string {
	return process.platform === 'win32' ? 'python' : 'python3';
}

/** Asks the installed Python whether it can import a module. Used to skip tests that need one. */
export function pythonHasModule(name: string): boolean {
	const result = spawnSync(pythonCommand(), ['-c', `import ${name}`], { windowsHide: true });
	return result.status === 0;
}

export function startPythonDriver(scriptPath: string = driverPath): PythonDriver {
	return startDriverProcess(pythonCommand(), [scriptPath]);
}
