import {
	escapeCodeRest,
	fileExtension,
	fenceBreakingCharacter,
	headingLine,
	languageSettingKey,
	listMarkerLine,
	openingFenceLine,
	orderedListMarker,
	terminalEscapeCode,
	thematicBreakLine,
	unfinishedEscapeCode,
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

/**
 * Removes terminal color and cursor codes from one piece of text.
 * A code split across two chunks is not joined: strip the whole text, or whole lines.
 */
export function stripAnsi(text: string): string {
	return text.replace(terminalEscapeCode, '');
}

/** Splits off a color or cursor code that is cut off at the end, so the next chunk can finish it. */
export function splitUnfinishedEscape(text: string): { complete: string; unfinished: string } {
	const match = unfinishedEscapeCode.exec(text);
	if (!match) return { complete: text, unfinished: '' };
	return { complete: text.slice(0, match.index), unfinished: match[0] };
}

/**
 * Drops the end of an escape code from the start of a text, for a code whose start was discarded.
 * `finished` is false when the text ends before the code does.
 */
export function skipEscapeRest(text: string): { rest: string; finished: boolean } {
	const end = escapeCodeRest.exec(text)?.[0] ?? '';
	const rest = text.slice(end.length);
	const lastIsFinal = end.length > 0 && end.charCodeAt(end.length - 1) >= 0x40;
	return { rest, finished: rest !== '' || lastIsFinal };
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

export interface ListMarker {
	indent: string;
	marker: string;
	spaces: string;
}

/** Splits a list item line into its indent, marker and the white space after it, or returns null. */
export function parseListMarkerLine(line: string): ListMarker | null {
	const match = listMarkerLine.exec(line);
	if (!match) return null;
	const [, indent = '', marker = '', spaces = ''] = match;
	return { indent, marker, spaces };
}

/** The start number of an ordered list marker such as `2.`, or null for a bullet. */
export function orderedListNumber(marker: string): number | null {
	const digits = orderedListMarker.exec(marker)?.[1];
	return digits === undefined ? null : Number(digits);
}

/** True for a heading or a thematic break, which end a list unless the item holds them. */
export function isHeadingOrBreak(line: string): boolean {
	return headingLine.test(line) || thematicBreakLine.test(line);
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
