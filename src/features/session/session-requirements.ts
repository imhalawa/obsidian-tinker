import { checkJava, describeJavaStatus, nodeExec } from '../java-help';
import type { JavaCheckResult } from '../java-help';
import { checkPython, describePythonStatus, type PythonCheckResult } from './check-python';
import { findProgramOnHost } from './host-program';
import { minimumJavaMajor } from './minimum-versions';
import type { SessionLanguage } from './session-language';

export interface RequirementChecks {
	checkJava: (command: string) => Promise<JavaCheckResult>;
	checkPython: (command: string) => Promise<PythonCheckResult>;
}

/** Runs the real programs: `java -version` and `python --version`. */
export const hostChecks: RequirementChecks = {
	checkJava: (command) =>
		checkJava({
			command,
			exec: nodeExec,
			minimum: minimumJavaMajor,
			findProgram: findProgramOnHost,
			platform: process.platform,
		}),
	checkPython: (command) =>
		checkPython({ command, exec: nodeExec, findProgram: findProgramOnHost }),
};

/**
 * Asks whether the language's program can run its driver.
 * Returns what to tell the user when it cannot, or null when all is well.
 */
export async function findProblem(
	language: SessionLanguage,
	command: string,
	checks: RequirementChecks,
): Promise<string | null> {
	if (language === 'java') {
		const result = await checks.checkJava(command);
		const path = 'path' in result ? result.path : undefined;
		return describeJavaStatus(result, { command, path, minimum: minimumJavaMajor });
	}
	return describePythonStatus(await checks.checkPython(command), { command });
}
