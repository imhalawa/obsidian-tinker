import { describe, expect, it } from 'vitest';
import { createNodeScheduler } from '../../../src/features/session';

describe('node scheduler', () => {
	it('runs a task after its delay', async () => {
		const scheduler = createNodeScheduler();
		await new Promise<void>((resolve) => scheduler.setTimer(resolve, 10));
		expect(scheduler.now()).toBeGreaterThan(0);
	});

	it('does not run a task that was cleared', async () => {
		const scheduler = createNodeScheduler();
		let ran = false;
		scheduler.clearTimer(
			scheduler.setTimer(() => {
				ran = true;
			}, 20),
		);
		await new Promise((resolve) => setTimeout(resolve, 80));
		expect(ran).toBe(false);
	});

	it('ignores a handle it did not give out', () => {
		expect(() => createNodeScheduler().clearTimer(undefined)).not.toThrow();
	});
});
