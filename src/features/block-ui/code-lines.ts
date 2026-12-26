import { fencesOf } from './fence-cache';
import { splitLines } from '../../text';
import { findLanguage, type LanguageEntry } from '../language-map';

export interface CodeLine {
	/** Line of the note, counted from 1. */
	line: number;
	/** Number shown for it, counted from 1 inside its block. */
	number: number;
	/** Characters in the longest line of its block, tabs counted as four. */
	width: number;
}

/** The code lines of every runnable block of a note, with the number each one shows. */
export function codeLineNumbers(note: string, languages: readonly LanguageEntry[]): CodeLine[] {
	const fences = fencesOf(note);
	// The lines as the editor has them, with any list or quote prefix, which widens the line too.
	const noteLines = fences.length > 0 ? splitLines(note) : [];
	return fences.flatMap((fence) => {
		if (!findLanguage(languages, fence.language)) return [];
		const count = fence.closeLine - fence.openLine - 1;
		let width = 0;
		for (let index = fence.openLine + 1; index < fence.closeLine; index++) {
			const text = noteLines[index] ?? '';
			width = Math.max(width, text.replaceAll('\t', '    ').length);
		}
		return Array.from({ length: Math.max(count, 0) }, (_, position) => ({
			line: fence.openLine + 2 + position,
			number: position + 1,
			width,
		}));
	});
}
