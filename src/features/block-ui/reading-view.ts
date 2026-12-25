import { MarkdownRenderChild, type MarkdownPostProcessorContext } from 'obsidian';
import type { BarDependencies } from './bar-dependencies';
import { createBarForBlock } from './bar-for-block';
import { blocksInSection, codeInSection } from './section-blocks';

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
		const note = await readNote(context.sourcePath).catch(() => null);
		// The element may not be in the page yet when this resumes, so that is not checked.
		if (note === null || unloaded) return;
		const blocks = blocksInSection(note, section, dependencies.getSettings().languages);
		for (const block of blocks) {
			const bar = createBarForBlock(
				dependencies,
				{
					path: context.sourcePath,
					index: block.index,
					language: block.language,
					getCode: () =>
						codeInSection(
							context.getSectionInfo(element)?.text ?? section.text,
							block.position,
						) ?? block.code,
				},
				element.ownerDocument,
			);
			bars.push(bar);
			element.append(bar.element);
		}
	};
}
