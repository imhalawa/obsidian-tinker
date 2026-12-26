import type { Text } from '@codemirror/state';
import { mapRangeToNote, type BlockLocation, type Diagnostic, type Position } from '../lsp';
import type { BlockError } from './error-marks';

function offsetOf(doc: Text, position: Position): number {
	const line = doc.line(Math.min(position.line + 1, doc.lines));
	return Math.min(line.from + position.character, line.to);
}

/** Where the block's errors stand in the document. An underline needs at least one character. */
export function errorOffsets(
	doc: Text,
	block: BlockLocation,
	lineOffset: number,
	diagnostics: readonly Diagnostic[],
): BlockError[] {
	return diagnostics.flatMap(({ range, message }) => {
		const inNote = mapRangeToNote(range, block, lineOffset);
		if (!inNote) return [];
		let from = offsetOf(doc, inNote.start);
		let to = offsetOf(doc, inNote.end);
		if (from === to) {
			const line = doc.lineAt(from);
			if (from > line.from) from -= 1;
			else if (to < line.to) to += 1;
			else return [];
		}
		return [{ from, to, message }];
	});
}
