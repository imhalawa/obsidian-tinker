import { splitLines } from '../../text';
import type { JavaHelp } from '../java-help';
import type { Completion, TextEdit } from '../lsp';
import { textForBlock } from './block-text';
import type { AddedLines, CompletionItem, CompletionSource } from './completion-source';
import { endsAfterDot } from './java-code';
import { keywordsByLanguage } from './keywords';
import { wordStartBefore } from './words-source';

/** LSP completion item kinds as CodeMirror names them. */
const kindNames: Readonly<Record<number, string>> = {
	2: 'method',
	5: 'property',
	6: 'variable',
	7: 'class',
	8: 'interface',
	9: 'namespace',
	13: 'enum',
	14: 'keyword',
	20: 'constant',
};

/**
 * The lines an edit adds to the block that starts at `blockStart`, or null when it does more than
 * add whole lines there. Only those can be put into a note without touching what is in it.
 */
function addedLines({ range, newText }: TextEdit, blockStart: number): AddedLines | null {
	const { start, end } = range;
	const inserts = start.line === end.line && start.character === 0 && end.character === 0;
	if (!inserts || start.line < blockStart || !newText.endsWith('\n')) return null;
	return { beforeLine: start.line - blockStart, lines: newText.slice(0, -1).split('\n') };
}

/** The item for the popup, or none when its edits cannot be made. */
function popupItem(found: Completion, blockStart: number): CompletionItem[] {
	const item: CompletionItem = { label: found.label };
	if (found.kind !== undefined) item.kind = kindNames[found.kind];
	if (found.detail !== undefined) item.detail = found.detail;
	if (found.insertText !== undefined) item.insertText = found.insertText;
	const added = found.additionalTextEdits.map((edit) => addedLines(edit, blockStart));
	if (!added.every((lines) => lines !== null)) return [];
	if (added.length) item.addedLines = added;
	return [item];
}

/**
 * Completions from the Java helper: members, names and imports. It gives no answer while the
 * helper cannot, so the next source answers. The helper reads the code and never runs it.
 */
export function createJavaSource(java: Pick<JavaHelp, 'complete'>): CompletionSource {
	return {
		async complete({ language, blockText, offsetInBlock, earlierBlocks, explicit }) {
			if (language.toLowerCase() !== 'java') return null;
			const wordStart = wordStartBefore(blockText, offsetInBlock);
			const typed = blockText.slice(wordStart, offsetInBlock);
			const before = blockText.slice(0, wordStart);
			const afterDot = endsAfterDot(before);
			if (typed === '' && !explicit && !(afterDot && before.endsWith('.'))) return null;

			const blocks = [...earlierBlocks, blockText].map((body) => ({ body }));
			const { text, startLines } = textForBlock(blocks, earlierBlocks.length);
			const blockStart = startLines.at(-1) ?? 0;
			const lines = splitLines(blockText.slice(0, offsetInBlock));
			const position = {
				line: blockStart + lines.length - 1,
				character: lines.at(-1)?.length ?? 0,
			};
			const answer = await java.complete({ text, startLines, position });
			if (!answer) return null;

			const items = answer.items
				.flatMap((found) => popupItem(found, blockStart))
				.filter((item) => item.label !== typed || item.addedLines);
			if (items.length === 0) return null;
			// After a dot only a member can stand.
			if (!afterDot) {
				const lower = typed.toLowerCase();
				for (const label of keywordsByLanguage['java'] ?? []) {
					if (label !== typed && label.startsWith(lower))
						items.push({ label, kind: 'keyword' });
				}
			}
			return { label: `Java ${answer.major}`, items };
		},
	};
}
