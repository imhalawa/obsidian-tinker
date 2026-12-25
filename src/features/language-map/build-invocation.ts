import type { Invocation, LanguageEntry } from './language-entry';
import { splitCommand } from './split-command';

/** Turns a language entry and the run file into a program and its arguments. */
export function buildInvocation(entry: LanguageEntry, filePath: string): Invocation {
	const [program, ...rest] = splitCommand(entry.command);
	if (program === undefined || program === '') throw new Error('The command is empty');
	return {
		program,
		args: rest.map((argument) => argument.split('{file}').join(filePath)),
	};
}
