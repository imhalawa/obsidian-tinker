import type { Transport } from '../client';

export type WorkerEventName = 'message' | 'error' | 'messageerror';

/** The part of a Web Worker that the transport uses. A real Worker fits it. */
export interface WorkerLike {
	postMessage(data: string): void;
	addEventListener(name: WorkerEventName, listener: (event: Event) => void): void;
	removeEventListener(name: WorkerEventName, listener: (event: Event) => void): void;
	terminate(): void;
}

/** Carries whole JSON strings to and from a Worker. A Worker error closes the transport. */
export function createWorkerTransport(worker: WorkerLike): Transport {
	let messageHandler: ((message: string) => void) | undefined;
	let closeHandler: (() => void) | undefined;
	let closed = false;
	let closeReported = false;

	const reportClose = () => {
		if (closeReported || !closeHandler) return;
		closeReported = true;
		closeHandler();
	};

	const onMessage = (event: Event) => {
		const data: unknown = 'data' in event ? event.data : undefined;
		if (typeof data === 'string') messageHandler?.(data);
	};
	const close = () => {
		if (closed) return;
		closed = true;
		worker.removeEventListener('message', onMessage);
		worker.removeEventListener('error', close);
		worker.removeEventListener('messageerror', close);
		worker.terminate();
		reportClose();
	};

	worker.addEventListener('message', onMessage);
	worker.addEventListener('error', close);
	worker.addEventListener('messageerror', close);

	return {
		send(message) {
			if (closed) throw new Error('The engine is closed');
			worker.postMessage(message);
		},
		onMessage(handler) {
			messageHandler = handler;
		},
		onClose(handler) {
			closeHandler = handler;
			if (closed) reportClose();
		},
		close,
	};
}
