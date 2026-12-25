import type { Scheduler } from '../features/block-session';

/** Timers of the main window. They keep running while a note is open in a popout window. */
export const windowScheduler: Scheduler = {
	now: () => Date.now(),
	setTimer: (task, delayMilliseconds) => window.setTimeout(task, delayMilliseconds),
	clearTimer: (handle) => {
		if (typeof handle === 'number') window.clearTimeout(handle);
	},
};
