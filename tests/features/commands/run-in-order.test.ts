import { describe, expect, it } from 'vitest';
import { describeBatch, runInOrder } from '../../../src/features/commands/run-in-order';

const blocks = [0, 1, 2].map((index) => ({ index, language: 'java', code: `c${index}` }));

describe('runInOrder', () => {
	it('runs one block after the other', async () => {
		const log: string[] = [];
		const result = await runInOrder(blocks, async (block) => {
			log.push(`start ${block.index}`);
			await Promise.resolve();
			log.push(`end ${block.index}`);
			return 'ok';
		});
		expect(log).toEqual(['start 0', 'end 0', 'start 1', 'end 1', 'start 2', 'end 2']);
		expect(result).toEqual({ ran: 3, stoppedAt: null, notRun: 0 });
	});

	it('stops at the first block that fails', async () => {
		const seen: number[] = [];
		const result = await runInOrder(blocks, (block) => {
			seen.push(block.index);
			return Promise.resolve(block.index === 1 ? 'failed' : 'ok');
		});
		expect(seen).toEqual([0, 1]);
		expect(result).toEqual({
			ran: 2,
			stoppedAt: { index: 1, reason: 'failed' },
			notRun: 1,
		});
	});

	it('stops when a block cannot run', async () => {
		const result = await runInOrder(blocks, () => Promise.resolve('not-run'));
		expect(result).toEqual({ ran: 0, stoppedAt: { index: 0, reason: 'not-run' }, notRun: 2 });
	});
});

describe('describeBatch', () => {
	it('says nothing more when everything ran', () => {
		expect(describeBatch({ ran: 3, stoppedAt: null, notRun: 0 }, 0)).toBeNull();
	});

	it('says how many blocks were skipped', () => {
		expect(describeBatch({ ran: 2, stoppedAt: null, notRun: 0 }, 1)).toBe(
			'Skipped 1 block that is not Java or has a package line.',
		);
		expect(describeBatch({ ran: 2, stoppedAt: null, notRun: 0 }, 2)).toBe(
			'Skipped 2 blocks that are not Java or have a package line.',
		);
	});

	it('says plainly that a block failed and what did not run', () => {
		expect(
			describeBatch({ ran: 2, stoppedAt: { index: 4, reason: 'failed' }, notRun: 1 }, 0),
		).toBe('Stopped at block 5 because it failed. 1 block did not run.');
		expect(
			describeBatch({ ran: 1, stoppedAt: { index: 0, reason: 'failed' }, notRun: 3 }, 2),
		).toBe(
			'Stopped at block 1 because it failed. 3 blocks did not run. Skipped 2 blocks that are not Java or have a package line.',
		);
	});

	it('says when a block was stopped or could not start', () => {
		expect(
			describeBatch({ ran: 1, stoppedAt: { index: 1, reason: 'not-run' }, notRun: 0 }, 0),
		).toBe('Stopped at block 2 because it did not run.');
	});
});
