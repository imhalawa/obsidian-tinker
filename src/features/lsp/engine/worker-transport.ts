import type { Transport } from '../client';

export type WorkerEventName = 'message' | 'error' | 'messageerror';

/** The part of a Web Worker that the transport uses. A real Worker fits it. */
export interface WorkerLike {
	postMessage(data: string): void;
	addEventListener(name: WorkerEventName, listener: (event: Event) => void): void;
	removeEventListener(name: WorkerEventName, listener: (event: Event) => void): void;
	terminate(): void;
}

export interface WorkerTransportOptions {
	/** Most characters held for a handler that is not installed yet. Past it the transport closes. */
	maxBufferedChars?: number;
}

const defaultMaxBufferedChars = 16 * 1024 * 1024;

/**
 * Carries whole JSON strings to and from a Worker. A Worker error closes the transport.
 * Messages that arrive before the message handler is set wait in order, up to a limit.
 * Past the limit the transport closes, so the loss is never silent.
 */
export function createWorkerTransport(
	worker: WorkerLike,
	options: WorkerTransportOptions = {},
): Transport {
	const maxBufferedChars = options.maxBufferedChars ?? defaultMaxBufferedChars;
	let messageHandler: ((message: string) => void) | undefined;
	let buffered: string[] = [];
	let bufferedChars = 0;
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
		if (typeof data !== 'string') return;
		if (messageHandler) {
			messageHandler(data);
			return;
		}
		bufferedChars += data.length;
		if (bufferedChars > maxBufferedChars) {
			buffered = [];
			bufferedChars = 0;
			close();
			return;
		}
		buffered.push(data);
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
			const waiting = buffered;
			buffered = [];
			bufferedChars = 0;
			waiting.forEach((message) => handler(message));
		},
		onClose(handler) {
			closeHandler = handler;
			if (closed) reportClose();
		},
		close,
	};
}
