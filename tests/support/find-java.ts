import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { checkJava, nodeExec } from '../../src/features/java-help';
import { findOnPath } from '../../src/features/language-map';

/** Finds a JDK 25 for the real helper. There is no skip: without one the tests fail on purpose. */
export async function findJava25(): Promise<string> {
	const javaHome = process.env['JAVA_HOME'];
	// Quoted, because the check splits a command at spaces.
	const candidates = [...(javaHome ? [`"${join(javaHome, 'bin', 'java')}"`] : []), 'java'];
	const problems: string[] = [];
	for (const command of candidates) {
		const result = await checkJava({
			command,
			exec: nodeExec,
			minimum: 25,
			findProgram: (program) =>
				findOnPath(program, {
					pathVariable: process.env['PATH'] ?? '',
					platform: process.platform,
					isFile: existsSync,
				}),
			platform: process.platform,
		});
		if (result.status === 'ok') return result.path;
		problems.push(`${command}: ${result.status}`);
	}
	throw new Error(
		`These tests need a full JDK 25 or newer, from JAVA_HOME or on PATH. Found: ${problems.join('; ')}.`,
	);
}
