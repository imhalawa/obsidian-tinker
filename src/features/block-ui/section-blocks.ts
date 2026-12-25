import { withoutTrailingCarriageReturn } from '../../text';
import { findFences } from '../blocks';
import { findLanguage, type LanguageEntry } from '../language-map';

/** What reading view tells us about the part of the note it is drawing. */
export interface Section {
	text: string;
	lineStart: number;
	lineEnd: number;
}

export interface SectionBlock {
	/** Number of the block among all fenced blocks of the note. */
	index: number;
	/** Number of the block among the fenced blocks of this section. */
	position: number;
	language: string;
	code: string;
}

const normalized = (text: string) =>
	text.split('\n').map(withoutTrailingCarriageReturn).join('\n').trimEnd();

/**
 * The runnable blocks of one section of reading view.
 * Gives nothing when the note no longer matches the section, because the numbers would be wrong.
 * Obsidian draws the section again when the note changes.
 */
export function blocksInSection(
	note: string,
	section: Section,
	languages: readonly LanguageEntry[],
): SectionBlock[] {
	const covered = note
		.split('\n')
		.slice(section.lineStart, section.lineEnd + 1)
		.join('\n');
	if (normalized(covered) !== normalized(section.text)) return [];
	const inside = findFences(note)
		.map((fence, index) => ({ fence, index }))
		.filter(
			({ fence }) => fence.openLine >= section.lineStart && fence.openLine <= section.lineEnd,
		);
	return inside.flatMap(({ fence, index }, position) => {
		const entry = findLanguage(languages, fence.language);
		return entry ? [{ index, position, language: entry.key, code: fence.body }] : [];
	});
}

/** The current code of a block, read from the section text of the moment. */
export function codeInSection(sectionText: string, position: number): string | undefined {
	return findFences(sectionText)[position]?.body;
}
