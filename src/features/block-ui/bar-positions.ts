import { fencesOf } from './fence-cache';
import { findLanguage, type LanguageEntry } from '../language-map';

export interface BarPosition {
	/** Number of the block among all fenced blocks of the note. */
	index: number;
	language: string;
	/** Document offset where the bar goes: the end of the closing fence line. */
	afterOffset: number;
}

/** Offset of the end of each line, before its line break. A break is `\n`, `\r\n` or a lone `\r`. */
function lineEndOffsets(note: string): number[] {
	const ends: number[] = [];
	for (let offset = 0; offset <= note.length; offset++) {
		const char = note[offset];
		if (char === undefined || char === '\n' || char === '\r') {
			ends.push(offset);
			if (char === '\r' && note[offset + 1] === '\n') offset++;
		}
	}
	return ends;
}

/** Where run bars go in a note. Pure: text in, offsets out. */
export function barPositions(note: string, languages: readonly LanguageEntry[]): BarPosition[] {
	const lineEnds = lineEndOffsets(note);
	return fencesOf(note).flatMap((fence, index) => {
		const entry = findLanguage(languages, fence.language);
		const afterOffset = lineEnds[fence.closeLine];
		return entry && afterOffset !== undefined
			? [{ index, language: entry.key, afterOffset }]
			: [];
	});
}
