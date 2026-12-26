import {
	escapeCodeRest,
	fileExtension,
	fenceBreakingCharacter,
	languageSettingKey,
	terminalEscapeCode,
	unfinishedEscapeCode,
	whitespaceCharacter,
	whitespaceRun,
} from './patterns';

/** Replaces Windows line breaks with `\n`. */
export function normalizeNewlines(text: string): string {
	return text.replaceAll('\r\n', '\n');
}

/** Splits text into lines. A line ends with `\n`, `\r\n` or a lone `\r`, as in the editor. */
export function splitLines(text: string): string[] {
	return normalizeNewlines(text).replaceAll('\r', '\n').split('\n');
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

export { javaPackageFolders } from './java-package';
export { applyColorCode, endStyle, parseAnsi, styleCodes } from './ansi';
export type { AnsiColor, AnsiSegment, AnsiStyle } from './ansi';
