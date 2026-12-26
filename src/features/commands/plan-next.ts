import { fenceAtLine, findFences } from '../blocks';
import { findLanguage, type LanguageEntry } from '../language-map';

export interface RunNextPlan {
	index: number;
	language: string;
	code: string;
	/** The first code line of the next block that Tinker can run, or null after the last one. */
	nextLine: number | null;
}

/**
 * The block the cursor is in, when Tinker can run it, and where the cursor goes after it runs.
 * Pure: reads text only.
 */
export function planRunNext(
	note: string,
	cursorLine: number,
	languages: readonly LanguageEntry[],
): RunNextPlan | null {
	const fences = findFences(note);
	const found = fenceAtLine(fences, cursorLine);
	if (!found || !findLanguage(languages, found.fence.language)) return null;
	const next = fences.find(
		(fence, index) => index > found.index && findLanguage(languages, fence.language),
	);
	return {
		index: found.index,
		language: found.fence.language,
		code: found.fence.body,
		nextLine: next ? next.openLine + 1 : null,
	};
}
