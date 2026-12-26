import { createDomSurface } from '../terminal';
import type { BarDependencies } from './bar-dependencies';
import { createRunBar, type RunBar } from './run-bar-view';

export interface BlockRef {
	path: string;
	index: number;
	language: string;
	/** Reads the current code of the block when it is needed. Nothing when the block is gone. */
	getCode(): string | undefined;
}

/** Builds the bar for one block, wired to its session, its saved output and the directory. */
export function createBarForBlock(
	dependencies: BarDependencies,
	block: BlockRef,
	document: Document,
): RunBar {
	const { registry, directory } = dependencies;
	const session = registry.sessionFor(block.path, block.index, block.getCode() ?? '');
	const release = registry.hold(block.path, block.index);
	const bar = createRunBar({
		document,
		session,
		setTooltip: (element, text) => dependencies.setTooltip(element, text),
		blockLabel: `block ${block.index + 1}, ${block.language}`,
		isOlderCode: () => registry.isOlderCode(block.path, block.index, block.getCode() ?? ''),
		onRun: () => {
			const code = block.getCode();
			// A block that is gone from the section must not run its old code.
			if (code !== undefined)
				dependencies.requestRun(block.path, block.index, block.language, code);
		},
		onClear: () => registry.clear(block.path, block.index),
		createSurface: (container) => {
			const surface = createDomSurface(container, {
				maxLines: dependencies.getSettings().maxOutputLines,
			});
			container.style.setProperty(
				'--tinker-terminal-lines',
				String(dependencies.getSettings().terminalLines),
			);
			return surface;
		},
	});
	const removeFromDirectory = directory.add(block.path, block.index, {
		focusOutput: () => {
			const output = bar.element.querySelector<HTMLElement>('.tinker-output');
			output?.focus();
			return output !== null && output.ownerDocument.activeElement === output;
		},
	});
	return {
		element: bar.element,
		dispose() {
			release();
			removeFromDirectory();
			bar.dispose();
		},
	};
}
