import { breaksFence, isFileExtension } from '../../text';
import type { LanguageEntry } from './language-entry';
import { splitCommand } from './split-command';

function hasUnclosedQuote(command: string): boolean {
	try {
		splitCommand(command);
		return false;
	} catch {
		return true;
	}
}

/** Returns the problems with an entry, in words for the settings page. Empty means valid. */
export function validateEntry(entry: LanguageEntry, otherKeys: readonly string[]): string[] {
	const problems: string[] = [];
	if (entry.key === '') problems.push('Give the language a name.');
	else if (breaksFence(entry.key)) problems.push('The name is one word with no spaces.');
	else if (otherKeys.some((key) => key.toLowerCase() === entry.key.toLowerCase()))
		problems.push('Another language already uses this name.');

	if (hasUnclosedQuote(entry.command)) problems.push('The command has an unclosed quote.');
	else {
		const [program] = splitCommand(entry.command);
		if (program === undefined || program === '') problems.push('Give a command to run.');
		else if (program.includes('{file}')) problems.push('The command cannot start with {file}.');
	}

	if (!isFileExtension(entry.extension))
		problems.push('Write the extension without a dot, like java.');

	if (entry.serverCommand?.trim() && hasUnclosedQuote(entry.serverCommand))
		problems.push('The language server command has an unclosed quote.');
	return problems;
}
