import {
	fileExtension,
	fenceBreakingCharacter,
	languageSettingKey,
	leadingQuoteMarkers,
	openingFenceLine,
	terminalEscapeCode,
	whitespaceCharacter,
	whitespaceRun,
} from './patterns';

/** Replaces Windows line breaks with `\n`. */
export function normalizeNewlines(text: string): string {
	return text.replaceAll('\r\n', '\n');
}

/** Drops one `\r` at the end of a line. */
export function withoutTrailingCarriageReturn(line: string): string {
	return line.endsWith('\r') ? line.slice(0, -1) : line;
}

export function isWhitespace(character: string): boolean {
	return whitespaceCharacter.test(character);
}

/** The first word of a text, or an empty string. */
export function firstWord(text: string): string {
	return text.trim().split(whitespaceRun)[0] ?? '';
}

/** Removes block quote markers (`> `) from the start of a line. */
export function withoutQuoteMarkers(line: string): string {
	return line.replace(leadingQuoteMarkers, '');
}

/**
 * Removes terminal color and cursor codes from one piece of text.
 * A code split across two chunks is not joined: strip the whole text, or whole lines.
 */
export function stripAnsi(text: string): string {
	return text.replace(terminalEscapeCode, '');
}

export interface OpeningFence {
	prefix: string;
	marker: string;
	rest: string;
}

/** Splits an opening fence line into its prefix, marker and the rest, or returns null. */
export function parseOpeningFenceLine(line: string): OpeningFence | null {
	const match = openingFenceLine.exec(line);
	if (!match) return null;
	const [, prefix = '', marker = '', rest = ''] = match;
	return { prefix, marker, rest };
}

/** True when a line is only fence characters, at least as many as the opening marker. */
export function isClosingFenceLine(line: string, marker: string): boolean {
	const fenceCharacter = marker.charAt(0);
	const trimmed = withoutQuoteMarkers(line.trim()).trim();
	return trimmed.length >= marker.length && [...trimmed].every((c) => c === fenceCharacter);
}

/** True when a language name has white space or a fence character in it. */
export function breaksFence(name: string): boolean {
	return fenceBreakingCharacter.test(name);
}

/** Reads `languages.0.command` into a position and a field name. */
export function parseLanguageSettingKey(key: string): { position: number; field: string } | null {
	const match = languageSettingKey.exec(key);
	const field = match?.[2];
	if (!match || field === undefined) return null;
	return { position: Number(match[1]), field };
}

/** True for a file extension written without a dot. */
export function isFileExtension(text: string): boolean {
	return fileExtension.test(text);
}
