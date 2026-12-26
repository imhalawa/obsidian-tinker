import { withoutTrailingCarriageReturn } from '../../text';
import type { BlockLocation, Position, Range } from './types';

function bodyLines(block: BlockLocation): string[] {
	// A block with no physical body line has body '', the same as one blank line.
	if (block.closeLine - block.openLine - 1 <= 0) return [];
	return block.body.split('\n').map((line) => withoutTrailingCarriageReturn(line));
}

/**
 * How many characters were removed from the start of each physical body line. Lines can differ,
 * for example `> ` on the fence line but only `>` on a later quote line.
 */
export function bodyPrefixWidths(
	noteLines: readonly string[],
	fence: Pick<BlockLocation, 'openLine' | 'closeLine' | 'body'>,
): number[] {
	const count = fence.closeLine - fence.openLine - 1;
	if (count <= 0) return [];
	const lines = fence.body.split('\n');
	return Array.from({ length: count }, (_, index) => {
		const noteLine = withoutTrailingCarriageReturn(noteLines[fence.openLine + 1 + index] ?? '');
		const bodyLine = withoutTrailingCarriageReturn(lines[index] ?? '');
		return noteLine.length - bodyLine.length;
	});
}

/** The note position where the block's code starts. */
function blockStart(block: BlockLocation): Position {
	return { line: block.openLine + 1, character: block.prefixWidths[0] ?? 0 };
}

function blockEnd(block: BlockLocation): Position {
	const lines = bodyLines(block);
	const lastIndex = lines.length - 1;
	return {
		line: block.openLine + 1 + lastIndex,
		character: (block.prefixWidths[lastIndex] ?? 0) + (lines[lastIndex] ?? '').length,
	};
}

/**
 * Maps a note position to a position in the virtual file, or null outside the body.
 * A character inside the prefix, or past the end of the line, is moved to the nearest edge.
 */
export function noteToVirtual(
	position: Position,
	block: BlockLocation,
	lineOffset: number,
): Position | null {
	const bodyLine = position.line - block.openLine - 1;
	const lineLength = bodyLines(block)[bodyLine]?.length;
	if (bodyLine < 0 || lineLength === undefined) return null;
	const character = Math.min(
		Math.max(position.character - (block.prefixWidths[bodyLine] ?? 0), 0),
		lineLength,
	);
	return { line: bodyLine + lineOffset, character };
}

/** Maps a virtual file position to the note, or null in the earlier blocks or past the body. */
export function virtualToNote(
	position: Position,
	block: BlockLocation,
	lineOffset: number,
): Position | null {
	const bodyLine = position.line - lineOffset;
	const lineLength = bodyLines(block)[bodyLine]?.length;
	if (bodyLine < 0 || lineLength === undefined) return null;
	return {
		line: block.openLine + 1 + bodyLine,
		character: (block.prefixWidths[bodyLine] ?? 0) + Math.min(position.character, lineLength),
	};
}

/**
 * Maps a diagnostic range to the note. A range wholly in the earlier blocks belongs to another
 * block, so it gives null. A range that reaches into this block from outside is cut at the edge.
 */
export function mapRangeToNote(
	range: Range,
	block: BlockLocation,
	lineOffset: number,
): Range | null {
	const bodyLineCount = bodyLines(block).length;
	if (bodyLineCount === 0) return null;
	const endsAtBlockStart =
		range.end.line === lineOffset && range.end.character === 0 && range.start.line < lineOffset;
	if (range.end.line < lineOffset || endsAtBlockStart) return null;
	if (range.start.line >= lineOffset + bodyLineCount) return null;
	const start = virtualToNote(range.start, block, lineOffset) ?? blockStart(block);
	const end = virtualToNote(range.end, block, lineOffset) ?? blockEnd(block);
	return { start, end };
}
