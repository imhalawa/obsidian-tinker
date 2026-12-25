import { MarkdownRenderChild, type MarkdownPostProcessorContext } from 'obsidian';
import { findFences } from '../blocks';
import { findLanguage } from '../language-map';
import type { BarDependencies } from './bar-dependencies';
import { createBarForBlock } from './bar-for-block';

/**
 * Adds the run bar to code blocks in reading view.
 * `readNote` returns the text of the note; the section info only says which lines the block covers.
 */
export function createReadingViewProcessor(
	dependencies: BarDependencies,
	readNote: (path: string) => Promise<string>,
) {
	return async (element: HTMLElement, context: MarkdownPostProcessorContext): Promise<void> => {
		const info = context.getSectionInfo(element);
		if (!info || element.querySelector('pre') === null) return;
		const note = await readNote(context.sourcePath);
		const fences = findFences(note);
		const index = fences.findIndex((fence) => fence.openLine === info.lineStart);
		const fence = fences[index];
		if (!fence || !findLanguage(dependencies.getSettings().languages, fence.language)) return;
		const bar = createBarForBlock(
			dependencies,
			{
				path: context.sourcePath,
				index,
				language: fence.language,
				getCode: () => findFences(note)[index]?.body ?? fence.body,
			},
			element.ownerDocument,
		);
		element.append(bar.element);
		const child = new MarkdownRenderChild(element);
		child.onunload = () => bar.dispose();
		context.addChild(child);
	};
}
