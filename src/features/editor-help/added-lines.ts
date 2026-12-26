import type { ChangeSpec, Text } from '@codemirror/state';
import type { Fence } from '../blocks';
import type { AddedLines } from './completion-source';

/**
 * What a new line of the block starts with: what stands before the opening fence, with a list
 * marker as spaces. A quote marker and a tab stay.
 */
function containerPrefix(fenceLine: string): string {
	const markers = [fenceLine.indexOf('```'), fenceLine.indexOf('~~~')].filter((at) => at >= 0);
	const before = fenceLine.slice(0, markers.length ? Math.min(...markers) : 0);
	return [...before]
		.map((character) => (character === '>' || character === '\t' ? character : ' '))
		.join('');
}

/**
 * The changes that add whole lines to a block. They only insert at the start of a note line, so
 * nothing of the note is replaced, also not a tab that is only partly indent.
 */
export function addedLineChanges(
	doc: Text,
	fence: Pick<Fence, 'openLine' | 'closeLine'>,
	added: readonly AddedLines[],
): ChangeSpec[] {
	// CodeMirror counts lines from 1, fences from 0.
	const prefix = containerPrefix(doc.line(fence.openLine + 1).text);
	return added
		.filter(({ beforeLine }) => fence.openLine + 1 + beforeLine < fence.closeLine)
		.map(({ beforeLine, lines }) => ({
			from: doc.line(fence.openLine + 2 + beforeLine).from,
			insert: lines.map((line) => `${prefix}${line}\n`).join(''),
		}));
}
