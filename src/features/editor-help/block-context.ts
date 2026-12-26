import { findFences } from '../blocks';
import { bodyPrefixWidths } from '../lsp';
import { findLanguage, type LanguageEntry } from '../language-map';
import type { CompletionRequest } from './completion-source';
import { wordStartBefore } from './words-source';

export interface BlockContext extends CompletionRequest {
	/** Note offset where the word before the cursor starts. */
	wordFrom: number;
}

/**
 * Finds the block of a known language that holds the cursor, or null. Only the body counts:
 * the fence lines are not code. Pure: note text and an offset in, plain data out.
 */
export function blockContext(
	note: string,
	cursor: number,
	languages: readonly LanguageEntry[],
): BlockContext | null {
	const noteLines = note.split('\n');
	let lineStart = 0;
	let cursorLine = 0;
	while (
		cursorLine < noteLines.length - 1 &&
		lineStart + (noteLines[cursorLine]?.length ?? 0) < cursor
	) {
		lineStart += (noteLines[cursorLine]?.length ?? 0) + 1;
		cursorLine++;
	}

	const fences = findFences(note);
	const index = fences.findIndex(
		(fence) => cursorLine > fence.openLine && cursorLine < fence.closeLine,
	);
	const fence = fences[index];
	const entry = fence ? findLanguage(languages, fence.language) : undefined;
	if (!fence || !entry) return null;

	const bodyLines = fence.body.split('\n');
	const bodyLine = cursorLine - fence.openLine - 1;
	const prefixWidth = bodyPrefixWidths(noteLines, fence)[bodyLine] ?? 0;
	const lineLength = bodyLines[bodyLine]?.length ?? 0;
	const character = Math.min(Math.max(cursor - lineStart - prefixWidth, 0), lineLength);
	const lineOffset = bodyLines.slice(0, bodyLine).reduce((sum, line) => sum + line.length + 1, 0);
	const offsetInBlock = lineOffset + character;
	const wordLength = offsetInBlock - wordStartBefore(fence.body, offsetInBlock);

	return {
		language: entry.key,
		blockText: fence.body,
		offsetInBlock,
		earlierBlocks: fences
			.slice(0, index)
			.filter((earlier) => findLanguage(languages, earlier.language)?.key === entry.key)
			.map((earlier) => earlier.body),
		wordFrom: cursor - wordLength,
	};
}
