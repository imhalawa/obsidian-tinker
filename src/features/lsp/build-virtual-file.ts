import type { BlockLocation, VirtualFile } from './types';

/**
 * Joins the earlier blocks of the same language and this block into one file, so names defined
 * earlier are known later. Every earlier body gets its own line break, so one block's last line
 * never joins the next block's first line.
 */
export function buildVirtualFile(
	earlierBlocks: string[],
	block: Pick<BlockLocation, 'body'>,
): VirtualFile {
	const context = earlierBlocks.map((body) => `${body}\n`).join('');
	return { text: context + block.body, lineOffset: context.split('\n').length - 1 };
}
