import { firstWord, parseOpeningFenceLine, withoutTrailingCarriageReturn } from '../../text';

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
	/** Text before the fence marker on its line, such as a list indent or `> `. */
	prefix: string;
}

interface OpenFence {
	marker: string;
	/** Text before the fence marker on its line. */
	prefix: string;
	infoString: string;
	/** How many `>` markers the opening line sits behind. */
	quoteDepth: number;
	/** Columns of white space between the quote markers and the fence. */
	indent: number;
}

const tabWidth = 4;

function columnsOf(whitespace: string): number {
	let columns = 0;
	for (const character of whitespace) columns += character === '\t' ? tabWidth : 1;
	return columns;
}

/** Removes `depth` quote markers from the start of a line, or returns null when it has fewer. */
function withoutQuotes(line: string, depth: number): string | null {
	let rest = line;
	for (let marker = 0; marker < depth; marker++) {
		rest = rest.trimStart();
		if (!rest.startsWith('>')) return null;
		rest = rest.slice(1);
		if (rest.startsWith(' ')) rest = rest.slice(1);
	}
	return rest;
}

/** Removes up to `columns` columns of leading white space. */
function withoutIndent(line: string, columns: number): string {
	let remaining = columns;
	let start = 0;
	while (remaining > 0 && start < line.length) {
		const character = line.charAt(start);
		if (character === ' ') remaining -= 1;
		else if (character === '\t') remaining -= tabWidth;
		else break;
		start++;
	}
	return line.slice(start);
}

function leadingWhitespace(line: string): string {
	return line.slice(0, line.length - line.trimStart().length);
}

function parseOpening(line: string): OpenFence | null {
	const opening = parseOpeningFenceLine(line);
	if (!opening) return null;
	const { prefix, marker, rest } = opening;
	const infoString = rest.trim();
	if (marker.startsWith('`') && infoString.includes('`')) return null;
	const quoteDepth = [...prefix].filter((character) => character === '>').length;
	const afterQuotes = withoutQuotes(prefix, quoteDepth) ?? '';
	return { marker, prefix, infoString, quoteDepth, indent: columnsOf(afterQuotes) };
}

const maxClosingIndent = 3;

function closes(open: OpenFence, line: string): boolean {
	const rest = withoutQuotes(line, open.quoteDepth);
	if (rest === null) return false;
	if (columnsOf(leadingWhitespace(rest)) > open.indent + maxClosingIndent) return false;
	const fence = rest.trim();
	const fenceCharacter = open.marker.charAt(0);
	return fence.length >= open.marker.length && [...fence].every((c) => c === fenceCharacter);
}

function stripPrefix(line: string, open: OpenFence): string {
	const rest = withoutQuotes(line, open.quoteDepth) ?? line;
	return withoutIndent(rest, open.indent);
}

/** Finds every closed fenced block in a note. Pure: reads text only. */
export function findFences(note: string): Fence[] {
	const lines = note.split('\n').map((line) => withoutTrailingCarriageReturn(line));
	const fences: Fence[] = [];
	let index = 0;
	while (index < lines.length) {
		const opening = parseOpening(lines[index] ?? '');
		if (!opening) {
			index++;
			continue;
		}
		let closeIndex = index + 1;
		while (closeIndex < lines.length && !closes(opening, lines[closeIndex] ?? '')) closeIndex++;
		if (closeIndex >= lines.length) {
			index++;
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
		index = closeIndex + 1;
	}
	return fences;
}
