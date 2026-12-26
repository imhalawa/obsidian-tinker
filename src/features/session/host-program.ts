import { existsSync, statSync } from 'node:fs';
import { findOnPath } from '../language-map';

/** Looks a program up on this computer's PATH, without running it. Returns its full path or null. */
export function findProgramOnHost(program: string): string | null {
	return findOnPath(program, {
		pathVariable: process.env['PATH'] ?? '',
		pathExtensions: process.env['PATHEXT'],
		platform: process.platform,
		isFile: (path) => existsSync(path) && statSync(path).isFile(),
	});
}
