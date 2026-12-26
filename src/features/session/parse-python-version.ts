import { splitLines } from '../../text';

export interface PythonVersion {
	major: number;
	minor: number;
}

const prefix = 'Python ';

/**
 * Reads the version from `python --version` output, such as `Python 3.13.1`.
 * Older Pythons print it on stderr: the caller passes both streams as one text.
 * Any other text, such as the Windows Store stub's notice, gives null.
 */
export function parsePythonVersion(output: string): PythonVersion | null {
	const line = splitLines(output)
		.map((candidate) => candidate.trim())
		.find((candidate) => candidate.startsWith(prefix));
	if (line === undefined) return null;
	const [major, minor] = line
		.slice(prefix.length)
		.split('.')
		.map((part) => Number.parseInt(part, 10));
	if (major === undefined || minor === undefined) return null;
	return Number.isNaN(major) || Number.isNaN(minor) ? null : { major, minor };
}
