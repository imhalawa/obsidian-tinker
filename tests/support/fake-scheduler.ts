import type { Scheduler } from '../../src/features/block-session';

/** A clock that only moves when a test says so. Timers fire in order of their time. */
export class FakeScheduler implements Scheduler {
	time = 0;
	private tasks: { id: number; at: number; task: () => void }[] = [];
	private next = 1;
	now = () => this.time;
	setTimer = (task: () => void, delayMilliseconds: number) => {
		const id = this.next++;
		this.tasks.push({ id, at: this.time + delayMilliseconds, task });
		return id;
	};
	clearTimer = (id: unknown) => {
		this.tasks = this.tasks.filter((entry) => entry.id !== id);
	};
	/** How many timers wait to fire. */
	pending = () => this.tasks.length;
	advance(milliseconds: number) {
		this.time += milliseconds;
		for (const entry of this.tasks
			.filter((candidate) => candidate.at <= this.time)
			.sort((a, b) => a.at - b.at)) {
			if (this.tasks.some((candidate) => candidate.id === entry.id)) {
				this.tasks = this.tasks.filter((candidate) => candidate.id !== entry.id);
				entry.task();
			}
		}
	}
}
