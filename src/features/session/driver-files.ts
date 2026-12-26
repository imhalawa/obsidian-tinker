import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import javaDriverText from './drivers/TinkerShell.java';
import pythonDriverText from './drivers/python-driver.py';
import type { SessionLanguage } from './session-language';

/** The names the drivers have on disk. Java needs the file name to match its class. */
const driverFileNames = {
	python: 'python-driver.py',
	java: 'TinkerShell.java',
} as const satisfies Record<SessionLanguage, string>;

/** The driver source, as it was embedded in the build from the real file. */
export function driverText(language: SessionLanguage): string {
	return language === 'python' ? pythonDriverText : javaDriverText;
}

export interface DriverFile {
	/** The folder made for this one session. */
	readonly folder: string;
	/** The driver file inside it. */
	readonly path: string;
	/** Removes the folder. Safe to call again. */
	remove(): Promise<void>;
}

/** Writes the driver to a new folder with a random name under the system temp folder. */
export async function writeDriverFile(
	language: SessionLanguage,
	tempRoot: string = tmpdir(),
): Promise<DriverFile> {
	await mkdir(tempRoot, { recursive: true });
	const folder = await mkdtemp(join(tempRoot, 'tinker-session-'));
	const path = join(folder, driverFileNames[language]);
	try {
		await writeFile(path, driverText(language));
	} catch (error) {
		await removeFolder(folder);
		throw error;
	}
	return { folder, path, remove: () => removeFolder(folder) };
}

function removeFolder(folder: string): Promise<void> {
	// A locked file on Windows can need a moment: rm retries.
	return rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
