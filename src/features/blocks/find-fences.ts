import {
	firstWord,
	isClosingFenceLine,
	parseOpeningFenceLine,
	withoutQuoteMarkers,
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
	/** Text before the fence marker on its line, such as a list indent or `> `. */
	prefix: string;
}

interface OpenFence {
	marker: string;
	prefix: string;
	infoString: string;
	openLine: number;
}

function parseOpening(line: string): OpenFence | null {
	const opening = parseOpeningFenceLine(line);
	if (!opening) return null;
	const { prefix, marker, rest } = opening;
	const infoString = rest.trim();
	if (marker.startsWith('`') && infoString.includes('`')) return null;
	return { marker, prefix, infoString, openLine: -1 };
}

function closes(open: OpenFence, line: string): boolean {
	return isClosingFenceLine(line, open.marker);
}

function stripPrefix(line: string, prefix: string): string {
	if (prefix === '') return line;
	if (line.startsWith(prefix)) return line.slice(prefix.length);
	return withoutQuoteMarkers(line.trimStart());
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
			.map((line) => stripPrefix(line, opening.prefix))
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
