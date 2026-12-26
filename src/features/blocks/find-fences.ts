import MarkdownIt from 'markdown-it';
import { firstWord, normalizeNewlines } from '../../text';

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

// The CommonMark rules decide what a fence is, so the editor and this plugin agree.
// Only the block rules matter here, so the inline rules stay off.
const parser = new MarkdownIt('commonmark');
parser.core.ruler.disable(['inline', 'text_join']);

/** Counts the lines of a code body. Every line of the body ends with a line break. */
function lineCount(content: string): number {
	return content === '' ? 0 : content.split('\n').length - 1;
}

/** Finds every closed fenced block in a note. Pure: reads text only. */
export function findFences(note: string): Fence[] {
	// A lone `\r` ends a line for the parser and for the editor. A final line break keeps the last body line whole.
	const text = normalizeNewlines(note).replaceAll('\r', '\n');
	const lines = text.split('\n');
	const fences: Fence[] = [];
	for (const token of parser.parse(`${text}\n`, {})) {
		if (token.type !== 'fence' || !token.map) continue;
		const [start, end] = token.map;
		// The parser ends an unclosed fence at the end of its container, one line short of a closed one.
		if (end - start !== lineCount(token.content) + 2) continue;
		const infoString = token.info.trim();
		const open = lines[start] ?? '';
		fences.push({
			language: firstWord(infoString).toLowerCase(),
			infoString,
			body: token.content.slice(0, -1),
			openLine: start,
			closeLine: end - 1,
			prefix: open.slice(0, open.indexOf(token.markup)),
		});
	}
	return fences;
}
