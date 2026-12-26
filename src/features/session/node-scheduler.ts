import { clearTimeout, setTimeout } from 'node:timers';
import type { Scheduler } from '../block-session';

/** Timers for code that runs outside a window. The plugin passes its window timers instead. */
export function createNodeScheduler(): Scheduler {
	const pending = new Map<number, NodeJS.Timeout>();
	let lastId = 0;
	return {
		now: () => Date.now(),
		setTimer: (task, delayMilliseconds) => {
			lastId += 1;
			const id = lastId;
			pending.set(
				id,
				setTimeout(() => {
					pending.delete(id);
					task();
				}, delayMilliseconds),
			);
			return id;
		},
		clearTimer: (handle) => {
			if (typeof handle !== 'number') return;
			clearTimeout(pending.get(handle));
			pending.delete(handle);
		},
	};
}
