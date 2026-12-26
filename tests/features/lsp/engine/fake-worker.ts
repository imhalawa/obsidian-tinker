import type { WorkerEventName, WorkerLike } from '../../../../src/features/lsp/engine';

type Listener = (event: Event) => void;

export class FakeWorker implements WorkerLike {
	readonly posted: unknown[] = [];
	terminated = 0;
	private readonly listeners = new Map<WorkerEventName, Set<Listener>>();

	postMessage(data: string): void {
		this.posted.push(data);
	}

	addEventListener(name: WorkerEventName, listener: Listener): void {
		const set = this.listeners.get(name) ?? new Set<Listener>();
		set.add(listener);
		this.listeners.set(name, set);
	}

	removeEventListener(name: WorkerEventName, listener: Listener): void {
		this.listeners.get(name)?.delete(listener);
	}

	terminate(): void {
		this.terminated += 1;
	}

	listenerCount(): number {
		return [...this.listeners.values()].reduce((sum, set) => sum + set.size, 0);
	}

	emit(name: WorkerEventName, fields: object = {}): void {
		const event = Object.assign(new Event(name), fields);
		[...(this.listeners.get(name) ?? [])].forEach((listener) => listener(event));
	}
}
