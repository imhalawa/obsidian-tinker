import type { JavaCheckResult } from './check-java';

export interface JavaStatusContext {
	/** The Java command the user configured. */
	command: string;
	/** The Java that was found, when known. */
	path?: string;
	minimum: number;
}

const changeCommand = 'Change the Java command in Tinker settings.';

/** The text to show the user for a Java check that did not pass, or null when Java is fine. */
export function describeJavaStatus(
	result: JavaCheckResult,
	context: JavaStatusContext,
): string | null {
	const { minimum } = context;
	switch (result.status) {
		case 'ok':
			return null;
		case 'missing':
			return `Java was not found. Install a JDK, version ${minimum} or newer, then restart Obsidian. Tried: ${result.command}. ${changeCommand}`;
		case 'tooOld':
			return `Tinker needs Java ${minimum} or newer. This computer has Java ${result.major}. ${changeCommand}`;
		case 'noCompiler':
			return `This Java is missing ${result.missingModules.join(', ')}. Install a full JDK, version ${minimum} or newer, and set the Java command in Tinker settings. Command: ${context.command}.`;
		case 'cannotStart':
			return `${result.message} ${changeCommand}`;
		case 'unknown':
			return `Tinker could not run ${context.path ?? result.path} to check Java. Command: ${result.command}. ${changeCommand}`;
	}
}
