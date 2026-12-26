import { withoutTrailingCarriageReturn } from '../../text';
import type { BlockLocation, Position, Range } from './types';

function bodyLines(block: BlockLocation): string[] {
	return block.body.split('\n').map((line) => withoutTrailingCarriageReturn(line));
}

/** The note position where the block's code starts. */
function blockStart(block: BlockLocation): Position {
	return { line: block.openLine + 1, character: block.prefix.length };
}

function blockEnd(block: BlockLocation): Position {
	const lines = bodyLines(block);
	const lastIndex = lines.length - 1;
	return {
		line: block.openLine + 1 + lastIndex,
		character: block.prefix.length + (lines[lastIndex] ?? '').length,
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
	const character = Math.min(Math.max(position.character - block.prefix.length, 0), lineLength);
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
		character: block.prefix.length + Math.min(position.character, lineLength),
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
	const endsAtBlockStart =
		range.end.line === lineOffset && range.end.character === 0 && range.start.line < lineOffset;
	if (range.end.line < lineOffset || endsAtBlockStart) return null;
	if (range.start.line >= lineOffset + bodyLineCount) return null;
	const start = virtualToNote(range.start, block, lineOffset) ?? blockStart(block);
	const end = virtualToNote(range.end, block, lineOffset) ?? blockEnd(block);
	return { start, end };
}
