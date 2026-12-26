import { existsSync, statSync } from 'node:fs';
import { findOnPath } from '../language-map';
import { checkJava, type JavaCheckResult } from './check-java';
import { minimumJava } from './java-errors';
import { nodeExec } from './node-exec';

/** Asks the Java of this run command what it is, looking it up on this computer's PATH. */
export function checkConfiguredJava(command: string): Promise<JavaCheckResult> {
	return checkJava({
		command,
		exec: nodeExec,
		minimum: minimumJava,
		findProgram: (program) =>
			findOnPath(program, {
				pathVariable: process.env['PATH'] ?? '',
				pathExtensions: process.env['PATHEXT'],
				platform: process.platform,
				isFile: (path) => existsSync(path) && statSync(path).isFile(),
			}),
		platform: process.platform,
	});
}
