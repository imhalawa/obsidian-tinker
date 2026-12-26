import type { BatchBlock } from './plan-batch';

/**
 * `not-run`: the block was stopped, was busy, or could not start. `changed`: the note was edited,
 * so the block is no longer the one that was planned.
 */
export type BlockResult = 'ok' | 'failed' | 'not-run' | 'changed';

export interface BatchResult {
	ran: number;
	stoppedAt: { index: number; reason: 'failed' | 'not-run' | 'changed' } | null;
	/** Blocks after the one that stopped the batch. */
	notRun: number;
}

/** Runs the blocks one after the other and stops at the first one that does not end well. */
export async function runInOrder(
	blocks: readonly BatchBlock[],
	runOne: (block: BatchBlock) => Promise<BlockResult>,
): Promise<BatchResult> {
	let ran = 0;
	for (const [position, block] of blocks.entries()) {
		const result = await runOne(block);
		if (result === 'ok') {
			ran++;
			continue;
		}
		if (result === 'failed') ran++;
		return {
			ran,
			stoppedAt: { index: block.index, reason: result },
			notRun: blocks.length - position - 1,
		};
	}
	return { ran, stoppedAt: null, notRun: 0 };
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

/** What to tell the user after a batch, or null when there is nothing to add. */
export function describeBatch(result: BatchResult, skipped: number): string | null {
	const parts: string[] = [];
	if (result.stoppedAt) {
		const number = result.stoppedAt.index + 1;
		if (result.stoppedAt.reason === 'changed') {
			parts.push(`The note changed. Stopped at block ${number}.`);
		} else {
			const why = result.stoppedAt.reason === 'failed' ? 'it failed' : 'it did not run';
			parts.push(`Stopped at block ${number} because ${why}.`);
		}
		if (result.notRun > 0) parts.push(`${plural(result.notRun, 'block')} did not run.`);
	}
	if (skipped > 0)
		parts.push(
			`Skipped ${plural(skipped, 'block')} that ${skipped === 1 ? 'is' : 'are'} not Java or ${skipped === 1 ? 'has' : 'have'} a package line.`,
		);
	return parts.length > 0 ? parts.join(' ') : null;
}
