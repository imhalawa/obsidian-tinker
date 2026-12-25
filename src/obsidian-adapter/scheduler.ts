import type { Scheduler } from '../features/block-session';

/** Timers of the window Obsidian runs in, so they also work in popout windows. */
export const windowScheduler: Scheduler = {
	now: () => Date.now(),
	setTimer: (task, delayMilliseconds) => window.setTimeout(task, delayMilliseconds),
	clearTimer: (handle) => {
		if (typeof handle === 'number') window.clearTimeout(handle);
	},
};
