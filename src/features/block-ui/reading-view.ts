import { MarkdownRenderChild, type MarkdownPostProcessorContext } from 'obsidian';
import type { BarDependencies } from './bar-dependencies';
import { createBarForBlock } from './bar-for-block';
import { createReadingCode } from './reading-cell';
import { blocksInSection, codeInSection, linesBefore, type SectionBlock } from './section-blocks';

/** The most lines of code that Tinker draws as a cell. */
const longestCell = 2000;

const trimEnd = (text: string) => text.trimEnd();

/**
 * Adds the run bar to code blocks in reading view.
 * `readNote` returns the text of the note. The section info only says which lines a section covers.
 */
export function createReadingViewProcessor(
	dependencies: BarDependencies,
	readNote: (path: string) => Promise<string>,
) {
	return async (element: HTMLElement, context: MarkdownPostProcessorContext): Promise<void> => {
		const section = context.getSectionInfo(element);
		if (!section) return;
		const bars: { dispose(): void }[] = [];
		let unloaded = false;
		const child = new MarkdownRenderChild(element);
		child.onunload = () => {
			unloaded = true;
			bars.forEach((bar) => bar.dispose());
		};
		context.addChild(child);
		// The element may not be in the page yet when this resumes, so only its unload counts.
		const note = await readNote(context.sourcePath).catch(() => null);
		if (note === null || unloaded) return;
		const before = linesBefore(note, section.lineStart);
		const blocks = blocksInSection(note, section, dependencies.getSettings().languages);
		// Plain code is better than no cell, so a highlighter that fails to load is not an error.
		const highlighter =
			blocks.length > 0 ? await dependencies.loadHighlighter().catch(() => null) : null;
		if (unloaded) return;
		// Obsidian's code box is replaced only when the section has one box for each of its fenced
		// blocks, runnable or not, and the box holds the code of the block.
		const boxes = [...element.querySelectorAll('pre')];
		const ownBox = (block: SectionBlock) => {
			const box = boxes.length === block.fenceCount ? boxes[block.position] : undefined;
			const code = box?.querySelector('code')?.textContent;
			return box &&
				code !== undefined &&
				code !== null &&
				trimEnd(code) === trimEnd(block.code)
				? box
				: undefined;
		};
		// A cell has a row for each line, so a very long block keeps Obsidian's own box.
		const cellBox = (block: SectionBlock) =>
			block.code.split('\n').length > longestCell ? undefined : ownBox(block);
		// Builds the cell first. Obsidian's box is swapped out as the last step, so when anything
		// fails the original stays and the note never loses its code.
		const drawCell = (box: Element, block: SectionBlock, barElement: HTMLElement): boolean => {
			let stopListening: () => void = () => undefined;
			try {
				const settings = dependencies.getSettings();
				const code = createReadingCode(element.ownerDocument, {
					code: block.code,
					language: block.language,
					label: `block ${block.index + 1}, ${block.language}`,
					highlighter,
					numbers: settings.showLineNumbers,
					wrap: settings.wrapLines,
					setTooltip: (target, text) => dependencies.setTooltip(target, text),
				});
				const cell = element.ownerDocument.createElement('div');
				cell.className = 'tinker-cell';
				cell.append(code.element, barElement);
				stopListening = dependencies.onSettingsChange(() => {
					const current = dependencies.getSettings();
					code.setWrap(current.wrapLines);
					code.setNumbers(current.showLineNumbers);
				});
				box.replaceWith(cell);
				bars.push({ dispose: stopListening });
				return true;
			} catch {
				stopListening();
				return false;
			}
		};
		for (const block of blocks) {
			const bar = createBarForBlock(
				dependencies,
				{
					path: context.sourcePath,
					index: block.index,
					language: block.language,
					// Only the code this bar was drawn for. When the note changed, the block at this place
					// may be another block, so nothing runs until Obsidian draws the section again.
					getCode: () => {
						const current = context.getSectionInfo(element);
						const code = current
							? codeInSection(current, block.position, block.language, before)
							: undefined;
						return code === block.code ? code : undefined;
					},
				},
				element.ownerDocument,
			);
			bars.push(bar);
			const box = cellBox(block);
			if (box && drawCell(box, block, bar.element)) continue;
			// Without a cell the bar goes right under its own box, so it never ends up under the
			// cell of a later block. Only when the box cannot be found does it go to the end.
			const own = ownBox(block);
			if (own) own.after(bar.element);
			else element.append(bar.element);
		}
	};
}
