import { MarkdownRenderChild, type MarkdownPostProcessorContext } from 'obsidian';
import type { BarDependencies } from './bar-dependencies';
import { createBarForBlock } from './bar-for-block';
import { blocksInSection, codeInSection, linesBefore } from './section-blocks';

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
			element.append(bar.element);
		}
	};
}
