import { findFences } from '../blocks';
import { findLanguage, type LanguageEntry } from '../language-map';
import { runsInSession } from '../sessions/runs-in-session';

export type BatchMode = 'all' | 'above' | 'below';

export interface BatchBlock {
	/** The number of the block among the blocks of the note. */
	index: number;
	language: string;
	code: string;
}

export interface BatchPlan {
	/** The blocks that run, in note order. */
	blocks: BatchBlock[];
	/** Blocks of the range that Tinker runs on their own, so a batch leaves them out. */
	skipped: number;
}

/**
 * Picks the blocks a batch runs. Only blocks that run in the shared Java session do. Pure: reads
 * text only. `above` takes the blocks that start at or before the cursor line. `below` takes the
 * blocks that end at or after it.
 */
export function planBatch(
	note: string,
	cursorLine: number,
	mode: BatchMode,
	languages: readonly LanguageEntry[],
	shareJava: boolean,
): BatchPlan {
	const blocks: BatchBlock[] = [];
	let skipped = 0;
	findFences(note).forEach((fence, index) => {
		const inRange =
			mode === 'all' ||
			(mode === 'above' ? fence.openLine <= cursorLine : fence.closeLine >= cursorLine);
		// A fence with no command in the language map is no block of Tinker.
		if (!inRange || !findLanguage(languages, fence.language)) return;
		if (runsInSession(fence.language, fence.body, shareJava))
			blocks.push({ index, language: fence.language, code: fence.body });
		else skipped++;
	});
	return { blocks, skipped };
}
