import {
	firstWord,
	isHeadingOrBreak,
	parseListMarkerLine,
	parseOpeningFenceLine,
	withoutTrailingCarriageReturn,
} from '../../text';

export interface Fence {
	/** First word of the info string, lower case. Empty when the fence has no info string. */
	language: string;
	infoString: string;
	/** Code between the fences, with the list indent and quote markers removed. */
	body: string;
	/** Zero-based line of the opening fence. */
	openLine: number;
	/** Zero-based line of the closing fence. */
	closeLine: number;
	/** Text before the fence marker on its line, such as a list indent, a list marker like `- ` or `> `. */
	prefix: string;
}

interface OpenFence {
	marker: string;
	/** Text before the fence marker on its line. */
	prefix: string;
	infoString: string;
	/** How many `>` markers the opening line sits behind. */
	quoteDepth: number;
	/** Columns between the quote markers and the fence. This much is removed from each body line. */
	indent: number;
	/** Columns the list item content starts at, or 0 outside a list. The closing fence is measured from here. */
	containerIndent: number;
}

/** The list item the scan is inside. */
interface ListItem {
	quoteDepth: number;
	/** Columns between the quote markers and the item content. */
	contentIndent: number;
	/** True when the last line was text of the item, so a less indented line may continue it. */
	lazy: boolean;
}

const tabWidth = 4;

/** A piece of a line and the column where it starts, so tabs reach the right tab stop. */
interface Remainder {
	text: string;
	column: number;
}

function columnAfter(column: number, character: string): number {
	return character === '\t' ? column + tabWidth - (column % tabWidth) : column + 1;
}

function columnsOf(text: string, startColumn: number): number {
	let column = startColumn;
	for (const character of text) column = columnAfter(column, character);
	return column - startColumn;
}

/** Removes one quote marker and the space after it, or returns null when there is none. */
function withoutQuote(from: Remainder): Remainder | null {
	let column = from.column;
	let start = 0;
	while (from.text.charAt(start) === ' ' || from.text.charAt(start) === '\t') {
		column = columnAfter(column, from.text.charAt(start));
		start++;
	}
	if (from.text.charAt(start) !== '>') return null;
	column++;
	const text = from.text.slice(start + 1);
	if (text.startsWith(' ')) return { text: text.slice(1), column: column + 1 };
	if (text.startsWith('\t')) {
		const width = columnAfter(column, '\t') - column;
		return { text: ' '.repeat(width - 1) + text.slice(1), column: column + 1 };
	}
	return { text, column };
}

/** Removes `depth` quote markers from the start of a line, or returns null when it has fewer. */
function withoutQuotes(line: string, depth: number): Remainder | null {
	let rest: Remainder | null = { text: line, column: 0 };
	for (let marker = 0; marker < depth && rest; marker++) rest = withoutQuote(rest);
	return rest;
}

/** Removes up to `columns` columns of leading white space. A tab cut in the middle becomes spaces. */
function withoutIndent(from: Remainder, columns: number): string {
	let column = from.column;
	const end = from.column + columns;
	let start = 0;
	while (column < end && start < from.text.length) {
		const character = from.text.charAt(start);
		if (character !== ' ' && character !== '\t') break;
		const next = columnAfter(column, character);
		if (next > end) return ' '.repeat(next - end) + from.text.slice(start + 1);
		column = next;
		start++;
	}
	return from.text.slice(start);
}

function leadingColumns(from: Remainder): number {
	const whitespace = from.text.slice(0, from.text.length - from.text.trimStart().length);
	return columnsOf(whitespace, from.column);
}

const maxFenceIndent = 3;

function withoutAllQuotes(line: string): { depth: number; rest: Remainder } {
	let depth = 0;
	let rest: Remainder = { text: line, column: 0 };
	for (let next = withoutQuote(rest); next; next = withoutQuote(rest)) {
		rest = next;
		depth++;
	}
	return { depth, rest };
}

/** The list item that is open after a line that is not part of a fence. */
function listAfter(list: ListItem | null, line: string): ListItem | null {
	const { depth, rest } = withoutAllQuotes(line);
	const inItem = list !== null && list.quoteDepth === depth;
	if (rest.text.trim() === '') {
		// A blank line without the quote marker leaves the quote, and the list in it.
		return list === null || depth < list.quoteDepth ? null : { ...list, lazy: false };
	}
	const insideContent = inItem && leadingColumns(rest) >= list.contentIndent;
	if (isHeadingOrBreak(rest.text)) return insideContent ? { ...list, lazy: false } : null;
	const marker = parseListMarkerLine(rest.text);
	if (marker) {
		const markerColumn = rest.column + leadingColumns(rest);
		const spaces = columnsOf(marker.spaces, markerColumn + marker.marker.length);
		const gap = spaces >= 1 && spaces <= 4 ? spaces : 1;
		const contentIndent = leadingColumns(rest) + marker.marker.length + gap;
		return { quoteDepth: depth, contentIndent, lazy: marker.spaces !== '' };
	}
	if (!inItem) return null;
	// A less indented line right after item text continues its paragraph.
	if (insideContent || list.lazy) return { ...list, lazy: true };
	return null;
}

const maxListGap = 4;

/** Columns of white space between the last list marker and the fence. */
function spacesAfterMarker(prefix: Remainder): number {
	const markers = prefix.text.trimEnd();
	const gap = prefix.text.slice(markers.length);
	return columnsOf(gap, prefix.column + columnsOf(markers, prefix.column));
}

/** The part of an opening prefix after its last quote marker. List markers before it are skipped. */
function afterLastQuote(prefix: string): Remainder {
	const last = prefix.lastIndexOf('>');
	if (last < 0) return { text: prefix, column: 0 };
	const column = columnsOf(prefix.slice(0, last + 1), 0);
	return withoutQuote({ text: prefix.slice(last), column: column - 1 }) ?? { text: '', column };
}

function parseOpening(line: string, list: ListItem | null): OpenFence | null {
	const opening = parseOpeningFenceLine(line);
	if (!opening) return null;
	const { prefix, marker, rest } = opening;
	const infoString = rest.trim();
	if (marker.startsWith('`') && infoString.includes('`')) return null;
	const quoteDepth = [...prefix].filter((character) => character === '>').length;
	const afterQuotes = afterLastQuote(prefix);
	const indent = columnsOf(afterQuotes.text, afterQuotes.column);
	const hasListMarker = afterQuotes.text.trim() !== '';
	if (hasListMarker && spacesAfterMarker(afterQuotes) > maxListGap) return null;
	const inList = list !== null && list.quoteDepth === quoteDepth && indent >= list.contentIndent;
	const containerIndent = hasListMarker ? indent : inList ? list.contentIndent : 0;
	if (!hasListMarker && indent - containerIndent > maxFenceIndent) return null;
	return { marker, prefix, infoString, quoteDepth, indent, containerIndent };
}

function closes(open: OpenFence, rest: Remainder): boolean {
	if (leadingColumns(rest) > open.containerIndent + maxFenceIndent) return false;
	const fence = rest.text.trim();
	const fenceCharacter = open.marker.charAt(0);
	return fence.length >= open.marker.length && [...fence].every((c) => c === fenceCharacter);
}

/** True when a line that is not blank sits left of the list item the fence is in. */
function leftItem(open: OpenFence, rest: Remainder): boolean {
	return rest.text.trim() !== '' && leadingColumns(rest) < open.containerIndent;
}

function stripPrefix(line: string, open: OpenFence): string {
	const rest = withoutQuotes(line, open.quoteDepth) ?? { text: line, column: 0 };
	return withoutIndent(rest, open.indent);
}

/**
 * The line that closes the fence, or null when it is never closed. An unclosed fence runs to the
 * end of its container: the note, the quote that ends it, or the list item that ends it.
 */
function findClose(
	lines: string[],
	from: number,
	open: OpenFence,
): { closeIndex: number | null; next: number } {
	for (let index = from; index < lines.length; index++) {
		const rest = withoutQuotes(lines[index] ?? '', open.quoteDepth);
		if (rest === null) return { closeIndex: null, next: index };
		if (leftItem(open, rest)) return { closeIndex: null, next: index };
		if (closes(open, rest)) return { closeIndex: index, next: index + 1 };
	}
	return { closeIndex: null, next: lines.length };
}

/** Finds every closed fenced block in a note. Pure: reads text only. */
export function findFences(note: string): Fence[] {
	const lines = note.split('\n').map((line) => withoutTrailingCarriageReturn(line));
	const fences: Fence[] = [];
	let list: ListItem | null = null;
	let index = 0;
	while (index < lines.length) {
		const line = lines[index] ?? '';
		const opening = parseOpening(line, list);
		if (!opening) {
			list = listAfter(list, line);
			index++;
			continue;
		}
		list =
			opening.containerIndent > 0
				? {
						quoteDepth: opening.quoteDepth,
						contentIndent: opening.containerIndent,
						lazy: false,
					}
				: null;
		const { closeIndex, next } = findClose(lines, index + 1, opening);
		if (closeIndex === null) {
			index = next;
			continue;
		}
		const body = lines
			.slice(index + 1, closeIndex)
			.map((line) => stripPrefix(line, opening))
			.join('\n');
		fences.push({
			language: firstWord(opening.infoString).toLowerCase(),
			infoString: opening.infoString,
			body,
			openLine: index,
			closeLine: closeIndex,
			prefix: opening.prefix,
		});
		index = next;
	}
	return fences;
}
