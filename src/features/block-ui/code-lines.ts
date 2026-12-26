import { findFences } from '../blocks';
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
	return findFences(note).flatMap((fence) => {
		if (!findLanguage(languages, fence.language)) return [];
		const count = fence.closeLine - fence.openLine - 1;
		const width = Math.max(
			0,
			...fence.body.split('\n').map((text) => text.replaceAll('\t', '    ').length),
		);
		return Array.from({ length: Math.max(count, 0) }, (_, position) => ({
			line: fence.openLine + 2 + position,
			number: position + 1,
			width,
		}));
	});
}
