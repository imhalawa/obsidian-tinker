import type { Fence } from './find-fences';

/** The block that contains a line (fences included), with its number among the blocks of the note. */
export function fenceAtLine(
	fences: readonly Fence[],
	line: number,
): { index: number; fence: Fence } | null {
	const index = fences.findIndex((fence) => line >= fence.openLine && line <= fence.closeLine);
	const fence = fences[index];
	return fence ? { index, fence } : null;
}
