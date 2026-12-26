import { withoutTrailingCarriageReturn } from '../../text';
import type { BlockLocation, LinePrefix, Position, Range } from './types';

function bodyLines(block: BlockLocation): string[] {
	// A block with no physical body line has body '', the same as one blank line.
	if (block.closeLine - block.openLine - 1 <= 0) return [];
	return block.body.split('\n').map((line) => withoutTrailingCarriageReturn(line));
}

/** The body line is the end of the note line, after any spaces the parser added. */
function linePrefix(noteLine: string, bodyLine: string): LinePrefix {
	// The parser replaces NUL, so compare the note line the same way.
	const line = noteLine.replaceAll('\0', '\uFFFD');
	let shared = 0;
	// A tab is never a space, so this stops at a partly removed tab.
	while (shared < bodyLine.length && line.at(-1 - shared) === bodyLine.at(-1 - shared)) {
		shared += 1;
	}
	return { removed: noteLine.length - shared, padding: bodyLine.length - shared };
}

/** Compares each body line with its note line. Lines can differ, such as `> ` and `>` in one quote. */
export function bodyPrefixes(
	noteLines: readonly string[],
	fence: Pick<BlockLocation, 'openLine' | 'closeLine' | 'body'>,
): LinePrefix[] {
	const count = fence.closeLine - fence.openLine - 1;
	if (count <= 0) return [];
	const lines = fence.body.split('\n');
	return Array.from({ length: count }, (_, index) =>
		linePrefix(
			withoutTrailingCarriageReturn(noteLines[fence.openLine + 1 + index] ?? ''),
			withoutTrailingCarriageReturn(lines[index] ?? ''),
		),
	);
}

/** The note character for a body character. The added spaces all stand on the removed tab. */
function noteCharacter(character: number, prefix: LinePrefix | undefined): number {
	const { removed, padding } = prefix ?? { removed: 0, padding: 0 };
	return character < padding ? removed - 1 : removed + character - padding;
}

/** The note position where the block's code starts. */
function blockStart(block: BlockLocation): Position {
	return { line: block.openLine + 1, character: noteCharacter(0, block.prefixes[0]) };
}

function blockEnd(block: BlockLocation): Position {
	const lines = bodyLines(block);
	const lastIndex = lines.length - 1;
	return {
		line: block.openLine + 1 + lastIndex,
		character: noteCharacter((lines[lastIndex] ?? '').length, block.prefixes[lastIndex]),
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
	const { removed, padding } = block.prefixes[bodyLine] ?? { removed: 0, padding: 0 };
	// Everything up to the removed characters, a partly removed tab included, is the line start.
	const character =
		position.character < removed
			? 0
			: Math.min(position.character - removed + padding, lineLength);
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
		character: noteCharacter(
			Math.min(position.character, lineLength),
			block.prefixes[bodyLine],
		),
	};
}

/** A range that ends among the added spaces covers the tab, so it ends after it. */
function rangeEnd(position: Position, block: BlockLocation, lineOffset: number): Position {
	const end = virtualToNote(position, block, lineOffset);
	if (!end) return blockEnd(block);
	const prefix = block.prefixes[position.line - lineOffset];
	const insideTab = position.character > 0 && position.character < (prefix?.padding ?? 0);
	return insideTab ? { line: end.line, character: end.character + 1 } : end;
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
	const empty =
		range.start.line === range.end.line && range.start.character === range.end.character;
	// An empty range must stay empty, or an insertion there would replace the tab.
	if (empty) return { start, end: start };
	return { start, end: rangeEnd(range.end, block, lineOffset) };
}
