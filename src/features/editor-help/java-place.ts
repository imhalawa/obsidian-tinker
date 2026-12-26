import type { Text } from '@codemirror/state';
import type { JavaPositionRequest } from '../java-help';
import { noteToVirtual, virtualToNote, type BlockLocation } from '../lsp';
import { codeBlocks, textForBlock } from './block-text';

/** A place in the code of a block, and how to ask the helper about it. */
export interface JavaPlace {
	request: JavaPositionRequest;
	/** The code of the block, and the place as an offset in it. */
	code: string;
	offset: number;
	/** The document offset of an offset in `code`. */
	noteOffset(offset: number): number;
}

// Parsing lives as long as the document object. A new edit makes a new document.
const parsed = new WeakMap<Text, { language: string; blocks: BlockLocation[] }>();

function blocksOf(doc: Text, language: string): BlockLocation[] {
	const known = parsed.get(doc);
	if (known?.language === language) return known.blocks;
	const blocks = codeBlocks(doc.toString(), language);
	parsed.set(doc, { language, blocks });
	return blocks;
}

/** The place at a document offset, or null outside the code of a block of this language. */
export function javaPlace(doc: Text, at: number, language: string): JavaPlace | null {
	const noteLine = doc.lineAt(at);
	const line = noteLine.number - 1;
	const blocks = blocksOf(doc, language);
	const index = blocks.findIndex((one) => line > one.openLine && line < one.closeLine);
	const block = blocks[index];
	if (!block) return null;
	const { text, startLines } = textForBlock(blocks, index);
	const first = startLines.at(-1) ?? 0;
	const position = noteToVirtual({ line, character: at - noteLine.from }, block, first);
	if (!position) return null;

	const lines = block.body.split('\n');
	const before = lines.slice(0, position.line - first);
	const offset = before.reduce((sum, one) => sum + one.length + 1, 0) + position.character;
	return {
		request: { text, startLines, position },
		code: block.body,
		offset,
		noteOffset(codeOffset) {
			const upTo = block.body.slice(0, codeOffset).split('\n');
			const found = virtualToNote(
				{ line: first + upTo.length - 1, character: upTo.at(-1)?.length ?? 0 },
				block,
				first,
			);
			return found ? doc.line(found.line + 1).from + found.character : at;
		},
	};
}
