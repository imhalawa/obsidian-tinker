import { splitLines } from '../../text';
import { findFences } from '../blocks';
import { findLanguage, type LanguageEntry } from '../language-map';

/** What reading view tells us about the part of the note it is drawing. */
export interface Section {
	text: string;
	lineStart: number;
	lineEnd: number;
}

export interface SectionBlock {
	/** How many fenced blocks the section has, runnable or not. */
	fenceCount: number;
	/** Number of the block among all fenced blocks of the note. */
	index: number;
	/** Number of the block among the fenced blocks of this section. */
	position: number;
	language: string;
	code: string;
}

const normalized = (text: string) => splitLines(text).join('\n').trimEnd();

/**
 * The lines of the section. Obsidian documents `text` as the text of the section, but in practice
 * it can hold the whole note, so it is cut down to the lines the section covers when it is longer.
 */
export function sectionLines(section: Section): string {
	const text = section.text.trimEnd();
	const lines = splitLines(text);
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
	const covered = splitLines(note)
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
		return entry
			? [
					{
						fenceCount: inside.length,
						index,
						position,
						language: entry.key,
						code: fence.body,
					},
				]
			: [];
	});
}

/** The note lines before the section, so a fence keeps the list or quote it sits in. */
export function linesBefore(note: string, lineStart: number): string {
	return splitLines(note).slice(0, lineStart).join('\n');
}

/** The text to parse and the line where the section starts in it. */
function withContext(section: Section, before: string): { text: string; offset: number } {
	const lines = splitLines(section.text.trimEnd());
	if (lines.length > section.lineEnd - section.lineStart + 1) {
		return { text: section.text.trimEnd(), offset: section.lineStart };
	}
	if (section.lineStart === 0) return { text: sectionLines(section), offset: 0 };
	const offset = splitLines(before).length;
	return { text: `${before}\n${sectionLines(section)}`, offset };
}

/**
 * The current code of a block, read from the section text of the moment.
 * `before` holds the note lines above the section, taken when it was drawn.
 */
export function codeInSection(
	section: Section,
	position: number,
	language: string,
	before = '',
): string | undefined {
	const { text, offset } = withContext(section, before);
	const lineEnd = offset + (section.lineEnd - section.lineStart);
	const fence = findFences(text).filter(
		(found) => found.openLine >= offset && found.openLine <= lineEnd,
	)[position];
	return fence?.language.toLowerCase() === language.toLowerCase() ? fence.body : undefined;
}
