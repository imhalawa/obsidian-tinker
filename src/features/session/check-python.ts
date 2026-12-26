import { splitCommand } from '../language-map';
import { minimumPython } from './minimum-versions';
import { parsePythonVersion } from './parse-python-version';

export type PythonCheckResult =
	| { status: 'ok'; path: string; major: number; minor: number }
	| { status: 'missing'; command: string }
	| { status: 'tooOld'; major: number; minor: number }
	/** Python was found but did not give a version. */
	| { status: 'unknown'; command: string; path: string };

export interface PythonCheckOptions {
	/** The user's Python run command. Its first word is the program. */
	command: string;
	/** Runs a program without a shell. Resolves stdout and stderr as one text, or rejects. */
	exec: (program: string, args: string[]) => Promise<string>;
	/** Looks the program up on PATH. Returns its full path or null. */
	findProgram: (program: string) => string | null;
}

function programOf(command: string): string {
	try {
		return splitCommand(command)[0] ?? '';
	} catch {
		return '';
	}
}

/** Finds out whether the configured Python can run the session driver. */
export async function checkPython(options: PythonCheckOptions): Promise<PythonCheckResult> {
	const { command } = options;
	const program = programOf(command);
	const path = program === '' ? null : options.findProgram(program);
	if (path === null) return { status: 'missing', command };
	let version;
	try {
		version = parsePythonVersion(await options.exec(path, ['--version']));
	} catch {
		version = null;
	}
	if (version === null) return { status: 'unknown', command, path };
	const { major, minor } = version;
	const tooOld =
		major < minimumPython.major ||
		(major === minimumPython.major && minor < minimumPython.minor);
	return tooOld ? { status: 'tooOld', major, minor } : { status: 'ok', path, major, minor };
}

const changeCommand = 'Change the Python command in Tinker settings.';

/** The text to show the user for a Python check that did not pass, or null when Python is fine. */
export function describePythonStatus(
	result: PythonCheckResult,
	context: { command: string },
): string | null {
	const needed = `${minimumPython.major}.${minimumPython.minor}`;
	switch (result.status) {
		case 'ok':
			return null;
		case 'missing':
			return `Python was not found. Install Python ${needed} or newer, then restart Obsidian. Tried: ${result.command}. ${changeCommand}`;
		case 'tooOld':
			return `Tinker needs Python ${needed} or newer. This computer has Python ${result.major}.${result.minor}. ${changeCommand}`;
		case 'unknown':
			return `Tinker could not run ${result.path} to check its version. Command: ${context.command}. ${changeCommand}`;
	}
}
