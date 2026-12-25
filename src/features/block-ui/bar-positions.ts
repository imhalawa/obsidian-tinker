import { withoutTrailingCarriageReturn } from '../../text';
import { findFences } from '../blocks';
import { findLanguage, type LanguageEntry } from '../language-map';

export interface BarPosition {
	/** Number of the block among all fenced blocks of the note. */
	index: number;
	language: string;
	/** Document offset where the bar goes: the end of the closing fence line. */
	afterOffset: number;
	/** The code of the block, so a change of the code can be noticed. */
	body: string;
}

/** Where run bars go in a note. Pure: text in, offsets out. */
export function barPositions(note: string, languages: readonly LanguageEntry[]): BarPosition[] {
	const lineEnds: number[] = [];
	let offset = 0;
	for (const line of note.split('\n')) {
		offset += withoutTrailingCarriageReturn(line).length;
		lineEnds.push(offset);
		offset += line.endsWith('\r') ? 2 : 1;
	}
	return findFences(note).flatMap((fence, index) => {
		const entry = findLanguage(languages, fence.language);
		const afterOffset = lineEnds[fence.closeLine];
		return entry && afterOffset !== undefined
			? [{ index, language: entry.key, afterOffset, body: fence.body }]
			: [];
	});
}
