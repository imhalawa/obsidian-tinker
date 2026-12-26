import type { WorkerLike } from './worker-transport';

/** The browser parts the builder uses. Tests replace them. */
export interface WorkerSourceDeps {
	createObjectURL(source: string): string;
	revokeObjectURL(url: string): void;
	createWorker(url: string): WorkerLike;
}

const browserDeps: WorkerSourceDeps = {
	createObjectURL: (source) =>
		URL.createObjectURL(new Blob([source], { type: 'text/javascript' })),
	revokeObjectURL: (url) => URL.revokeObjectURL(url),
	createWorker: (url) => new Worker(url),
};

/** Builds a Worker from JavaScript source text. The blob URL is revoked when the Worker is terminated or fails. */
export function createWorkerFromSource(
	source: string,
	deps: WorkerSourceDeps = browserDeps,
): WorkerLike {
	const url = deps.createObjectURL(source);
	let revoked = false;
	const revoke = () => {
		if (revoked) return;
		revoked = true;
		deps.revokeObjectURL(url);
	};
	let worker: WorkerLike;
	try {
		worker = deps.createWorker(url);
	} catch (error) {
		revoke();
		throw error;
	}
	// The URL must stay valid until the Worker has loaded its script, so it is revoked only when
	// the Worker is terminated or reports an error.
	worker.addEventListener('error', revoke);
	return {
		postMessage: (data) => worker.postMessage(data),
		addEventListener: (name, listener) => worker.addEventListener(name, listener),
		removeEventListener: (name, listener) => worker.removeEventListener(name, listener),
		terminate() {
			worker.terminate();
			revoke();
		},
	};
}
