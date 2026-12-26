import {
	type ListMarker,
	firstWord,
	isHeadingOrBreak,
	orderedListNumber,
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
	/** For each quote marker, columns from the end of the quote before it to where its container starts. */
	quoteOffsets: number[];
	/** Columns between the quote markers and the fence. This much is removed from each body line. */
	indent: number;
	/** Columns the list item content starts at, or 0 outside a list. The closing fence is measured from here. */
	containerIndent: number;
	/** The innermost list item around the fence, in this quote or a shallower one, or null. */
	item: ListItem | null;
}

/** What the scan knows after a line: the open list items and the open paragraph. */
interface Scan {
	/** The innermost open list item. Its parents are the ones around it. */
	list: ListItem | null;
	/** The quote depth of the open paragraph, or null when none is open. A less indented line may continue it. */
	paragraph: number | null;
}

/** A list item the scan is inside. */
interface ListItem {
	quoteDepth: number;
	/** Columns between the quote markers and the item content. */
	contentIndent: number;
	/** The item this one is nested in. It may sit in a shallower quote. */
	parent: ListItem | null;
}

const tabWidth = 4;
const maxFenceIndent = 3;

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

/**
 * Removes one quote marker and the space after it, or returns null when there is none. The marker
 * must sit within three columns of `base`, where its container starts. Further in is indented code.
 */
function withoutQuote(from: Remainder, base: number): Remainder | null {
	let column = from.column;
	let start = 0;
	while (from.text.charAt(start) === ' ' || from.text.charAt(start) === '\t') {
		column = columnAfter(column, from.text.charAt(start));
		start++;
	}
	if (from.text.charAt(start) !== '>') return null;
	if (column < base || column - base > maxFenceIndent) return null;
	column++;
	const text = from.text.slice(start + 1);
	if (text.startsWith(' ')) return { text: text.slice(1), column: column + 1 };
	if (text.startsWith('\t')) {
		const width = columnAfter(column, '\t') - column;
		return { text: ' '.repeat(width - 1) + text.slice(1), column: column + 1 };
	}
	return { text, column };
}

/** Removes the quote markers of a fence, each measured from the quote before it on this line. */
function withoutQuotes(line: string, offsets: number[]): Remainder | null {
	let rest: Remainder | null = { text: line, column: 0 };
	for (const offset of offsets) {
		if (!rest) break;
		rest = withoutQuote(rest, rest.column + offset);
	}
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

/** The innermost item at this quote depth whose content starts at or before the column. */
function enclosing(list: ListItem | null, column: number, depth: number): ListItem | null {
	for (let item = list; item && item.quoteDepth >= depth; item = item.parent) {
		if (item.quoteDepth === depth && item.contentIndent <= column) return item;
	}
	return null;
}

/** The column where the container of the next token starts: the item content, else the quote. */
function containerStart(rest: Remainder, depth: number, list: ListItem | null): number {
	const item = enclosing(list, leadingColumns(rest), depth);
	return rest.column + (item?.contentIndent ?? 0);
}

interface QuotedLine {
	depth: number;
	rest: Remainder;
	/** The innermost item the line sits in, at its own quote depth or in a shallower one. */
	holder: ListItem | null;
}

function withoutAllQuotes(line: string, list: ListItem | null): QuotedLine {
	let depth = 0;
	let rest: Remainder = { text: line, column: 0 };
	let holder: ListItem | null = null;
	for (;;) {
		holder = enclosing(list, leadingColumns(rest), depth) ?? holder;
		const next = withoutQuote(rest, containerStart(rest, depth, list));
		if (!next) return { depth, rest, holder };
		rest = next;
		depth++;
	}
}

/** The items that are still open in a quote of this depth, which drops those in deeper quotes. */
function withinDepth(list: ListItem | null, depth: number): ListItem | null {
	let item = list;
	while (item && item.quoteDepth > depth) item = item.parent;
	return item;
}

/** True when a line is a heading or a thematic break, measured from the content of its item. */
function startsHeadingOrBreak(rest: Remainder, container: ListItem | null): boolean {
	const relative = leadingColumns(rest) - (container?.contentIndent ?? 0);
	return relative <= maxFenceIndent && isHeadingOrBreak(rest.text.trimStart());
}

interface OpenedItems {
	/** The innermost item the line starts. Its parent chain holds the others. */
	item: ListItem;
	/** True when text follows the last marker, so the item has an open paragraph. */
	paragraph: boolean;
}

/**
 * True when a list marker may start a list at a place where it would interrupt a paragraph. An
 * empty item may not, and an ordered list must start at 1.
 */
function mayInterrupt(marker: ListMarker, content: string): boolean {
	const number = orderedListNumber(marker.marker);
	return content !== '' && (number === null || number === 1);
}

/**
 * Starts one list item for every list marker in a row on a line, such as `- - item`. Null when
 * the line starts no item: its first marker is indented four columns past its container, or it
 * would interrupt a paragraph and may not.
 */
function openItems(
	rest: Remainder,
	depth: number,
	holder: ListItem | null,
	interrupting: boolean,
): OpenedItems | null {
	let current = rest;
	let parent = holder;
	let opened: OpenedItems | null = null;
	for (;;) {
		const marker = parseListMarkerLine(current.text);
		if (!marker) return opened;
		const markerColumn = current.column + columnsOf(marker.indent, current.column);
		const outer = opened === null && holder?.quoteDepth === depth ? holder.contentIndent : 0;
		const start = opened === null ? rest.column : current.column;
		if (markerColumn - start - outer > maxFenceIndent) return null;
		const afterBullet = markerColumn + marker.marker.length;
		const spaces = columnsOf(marker.spaces, afterBullet);
		const content = current.text.slice(marker.indent.length + marker.marker.length).trim();
		if (opened === null && interrupting && !mayInterrupt(marker, content)) return null;
		// An item that starts with a blank line gets one column of padding, whatever follows the marker.
		const gap = content !== '' && spaces >= 1 && spaces <= maxListGap ? spaces : 1;
		const item: ListItem = {
			quoteDepth: depth,
			contentIndent: afterBullet + gap - rest.column,
			parent,
		};
		const plain = content !== '' && gap === spaces && !isHeadingOrBreak(content);
		opened = { item, paragraph: plain };
		if (!plain) return opened;
		current = afterMarker(current, marker);
		parent = item;
	}
}

/** True when a line sits four columns past its container, so it is code and starts no paragraph. */
function isIndentedCode(rest: Remainder, container: ListItem | null): boolean {
	return leadingColumns(rest) - (container?.contentIndent ?? 0) > maxFenceIndent;
}

/** What is open after a line that is not part of a fence. */
function scanLine(scan: Scan, line: string): Scan {
	const { depth, rest, holder } = withoutAllQuotes(line, scan.list);
	if (rest.text.trim() === '') {
		// A blank line without the quote marker leaves the quote, and the items in it.
		return { list: withinDepth(scan.list, depth), paragraph: null };
	}
	const container = holder?.quoteDepth === depth ? holder : null;
	if (startsHeadingOrBreak(rest, container)) return { list: holder, paragraph: null };
	// A marker interrupts a paragraph only when every container around the paragraph matches.
	const interrupting = scan.paragraph === depth && holder === scan.list;
	const opened = openItems(rest, depth, holder, interrupting);
	if (opened) return { list: opened.item, paragraph: opened.paragraph ? depth : null };
	// A less indented line right after paragraph text continues the paragraph.
	if (scan.paragraph !== null && depth <= scan.paragraph) return scan;
	return { list: holder, paragraph: isIndentedCode(rest, container) ? null : depth };
}

const maxListGap = 4;

/** True when a list marker has five or more columns of white space after it, which makes code. */
function hasWidePadding(from: Remainder, marker: ListMarker): boolean {
	const start = from.column + columnsOf(marker.indent + marker.marker, from.column);
	return columnsOf(marker.spaces, start) > maxListGap;
}

/** The part of an opening prefix after its last quote marker. List markers before it are skipped. */
function afterLastQuote(prefix: string): Remainder {
	const last = prefix.lastIndexOf('>');
	if (last < 0) return { text: prefix, column: 0 };
	const column = columnsOf(prefix.slice(0, last + 1), 0);
	const quote = { text: prefix.slice(last), column: column - 1 };
	return withoutQuote(quote, quote.column) ?? { text: '', column };
}

/** The text after a list marker and the white space behind it. */
function afterMarker(from: Remainder, marker: ListMarker): Remainder {
	const length = marker.indent.length + marker.marker.length + marker.spaces.length;
	const column = from.column + columnsOf(from.text.slice(0, length), from.column);
	return { text: from.text.slice(length), column };
}

interface Walked {
	/** For each quote marker in the prefix, columns from the end of the quote before it to where its container starts. */
	offsets: number[];
	/** The innermost list item around the fence, or null. */
	item: ListItem | null;
}

/**
 * Reads the quote and list markers of an opening prefix. Null when a quote marker, a list marker
 * or the fence is indented four columns past its container, so the line is code.
 */
function walkPrefix(prefix: string, scan: Scan): Walked | null {
	const offsets: number[] = [];
	let quoteEnd = 0;
	let rest: Remainder = { text: prefix, column: 0 };
	// A marker fixes the container start for what follows it. Null means the items from earlier lines.
	let fixed: number | null = null;
	let chain = scan.list;
	let item: ListItem | null = null;
	for (;;) {
		const depth = offsets.length;
		if (fixed === null) item = enclosing(chain, leadingColumns(rest), depth) ?? item;
		const base = fixed ?? containerStart(rest, depth, chain);
		const quote = withoutQuote(rest, base);
		if (quote) {
			offsets.push(base - quoteEnd);
			quoteEnd = quote.column;
			rest = quote;
			fixed = null;
			continue;
		}
		// A quote, list marker or fence indented four columns past its container is code.
		if (rest.column + leadingColumns(rest) - base > maxFenceIndent) return null;
		if (rest.text.trimStart().startsWith('>')) return null;
		const marker = parseListMarkerLine(rest.text);
		if (!marker) return { offsets, item };
		if (hasWidePadding(rest, marker)) return null;
		// The first marker after the start or a quote interrupts a paragraph that is open in that place.
		const interrupting = fixed === null && scan.paragraph === depth && item === scan.list;
		if (interrupting && !mayInterrupt(marker, 'fence')) return null;
		rest = afterMarker(rest, marker);
		fixed = rest.column;
		item = { quoteDepth: depth, contentIndent: rest.column - quoteEnd, parent: item };
		chain = item;
	}
}

function parseOpening(line: string, scan: Scan): OpenFence | null {
	const opening = parseOpeningFenceLine(line);
	if (!opening) return null;
	const { prefix, marker, rest } = opening;
	const infoString = rest.trim();
	if (marker.startsWith('`') && infoString.includes('`')) return null;
	const walked = walkPrefix(prefix, scan);
	if (!walked) return null;
	const { offsets, item } = walked;
	const quoteDepth = offsets.length;
	const afterQuotes = afterLastQuote(prefix);
	const containerIndent = item?.quoteDepth === quoteDepth ? item.contentIndent : 0;
	return {
		marker,
		prefix,
		infoString,
		quoteDepth,
		quoteOffsets: offsets,
		indent: columnsOf(afterQuotes.text, afterQuotes.column),
		containerIndent,
		item,
	};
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
	const rest = withoutQuotes(line, open.quoteOffsets) ?? { text: line, column: 0 };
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
		const rest = withoutQuotes(lines[index] ?? '', open.quoteOffsets);
		if (rest === null) return { closeIndex: null, next: index };
		if (leftItem(open, rest)) return { closeIndex: null, next: index };
		if (closes(open, rest)) return { closeIndex: index, next: index + 1 };
	}
	return { closeIndex: null, next: lines.length };
}

/** What is open after a fence: the items around it, and no paragraph. */
function scanAfterFence(opening: OpenFence): Scan {
	return { list: opening.item, paragraph: null };
}

/** Finds every closed fenced block in a note. Pure: reads text only. */
export function findFences(note: string): Fence[] {
	const lines = note.split('\n').map((line) => withoutTrailingCarriageReturn(line));
	const fences: Fence[] = [];
	let scan: Scan = { list: null, paragraph: null };
	let index = 0;
	while (index < lines.length) {
		const line = lines[index] ?? '';
		const opening = parseOpening(line, scan);
		if (!opening) {
			scan = scanLine(scan, line);
			index++;
			continue;
		}
		scan = scanAfterFence(opening);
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
