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
 * The lines of the section. Obsidian documents `text` as the text of the section, but in practice
 * it can hold the whole note, so it is cut down to the lines the section covers when it is longer.
 */
export function sectionLines(section: Section): string {
	let text = section.text;
	while (text.endsWith('\n')) text = text.slice(0, -1);
	const lines = text.split('\n');
	const span = section.lineEnd - section.lineStart + 1;
	return lines.length > span
		? lines.slice(section.lineStart, section.lineEnd + 1).join('\n')
		: text;
}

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
	if (normalized(covered) !== normalized(sectionLines(section))) return [];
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
export function codeInSection(
	section: Section,
	position: number,
	language: string,
): string | undefined {
	const fence = findFences(sectionLines(section))[position];
	return fence?.language.toLowerCase() === language.toLowerCase() ? fence.body : undefined;
}
