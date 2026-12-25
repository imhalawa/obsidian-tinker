import { isWhitespace } from '../../text';

/**
 * Splits a command into arguments the way a person reads it: spaces separate, quotes group.
 * Nothing else is special, so `;`, `|`, `$` and backticks stay plain text. No shell ever sees the result.
 */
export function splitCommand(command: string): string[] {
	const parts: string[] = [];
	let current = '';
	let started = false;
	let quote: '"' | "'" | null = null;
	for (let index = 0; index < command.length; index++) {
		const character = command.charAt(index);
		if (quote) {
			if (character === quote) quote = null;
			else if (quote === '"' && character === '\\' && command.charAt(index + 1) === '"') {
				current += '"';
				index++;
			} else current += character;
		} else if (character === '"' || character === "'") {
			quote = character;
			started = true;
		} else if (isWhitespace(character)) {
			if (started) parts.push(current);
			current = '';
			started = false;
		} else {
			current += character;
			started = true;
		}
	}
	if (quote) throw new Error('Unclosed quote');
	if (started) parts.push(current);
	return parts;
}
