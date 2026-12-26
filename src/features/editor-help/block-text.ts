import { findFences } from '../blocks';
import { bodyPrefixes, buildVirtualFile, type BlockLocation } from '../lsp';

/** The blocks of one language in a note, in order, with what position mapping needs. */
export function codeBlocks(note: string, language: string): BlockLocation[] {
	const lines = note.split('\n');
	return findFences(note)
		.filter((fence) => fence.language === language)
		.map(({ openLine, closeLine, body }) => ({
			openLine,
			closeLine,
			body,
			prefixes: bodyPrefixes(lines, { openLine, closeLine, body }),
		}));
}

/** The blocks up to this one as one text, and the line where each of them starts. */
export function textForBlock(
	blocks: readonly Pick<BlockLocation, 'body'>[],
	index: number,
): { text: string; startLines: number[] } {
	const bodies = blocks.slice(0, index + 1).map((block) => block.body);
	const startLines = bodies.map(
		(_, at) => buildVirtualFile(bodies.slice(0, at), { body: '' }).lineOffset,
	);
	const block = bodies.at(-1) ?? '';
	return { text: buildVirtualFile(bodies.slice(0, -1), { body: block }).text, startLines };
}
