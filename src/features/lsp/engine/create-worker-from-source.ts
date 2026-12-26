import type { WorkerLike } from './worker-transport';

/** Builds a Worker from JavaScript source text. The blob URL is revoked when the Worker ends. */
export function createWorkerFromSource(source: string): WorkerLike {
	const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
	const worker = new Worker(url);
	let revoked = false;
	const revoke = () => {
		if (revoked) return;
		revoked = true;
		URL.revokeObjectURL(url);
	};
	// The browser has read the source by the time the Worker has started, but a crash before that
	// also needs the URL freed, so revoke on first error too.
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
