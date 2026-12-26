import { clearTimeout, setTimeout } from 'node:timers';
import type { Transport } from '../client';
import { createWorkerTransport, type WorkerLike } from './worker-transport';

export interface EngineTimers {
	setTimeout(run: () => void, ms: number): unknown;
	clearTimeout(handle: unknown): void;
}

export interface EngineHostOptions {
	start: () => WorkerLike | Promise<WorkerLike>;
	/** Stop the engine after this long without use or touch. */
	idleMs: number;
	timers?: EngineTimers;
}

export interface EngineHost {
	/** Starts the engine when needed. Concurrent callers get the same transport. */
	use(): Promise<Transport>;
	/**
	 * Marks activity so the idle stop waits longer. Does nothing while stopped. Callers must call
	 * it on each request and each response, and nothing else.
	 */
	touch(): void;
	dispose(): void;
}

const nodeTimers: EngineTimers = { setTimeout, clearTimeout };

/**
 * The transport it hands out serves one client at a time: it keeps one close handler and the
 * inner transport keeps one message handler, so a later client replaces an earlier one.
 */
export function createEngineHost(options: EngineHostOptions): EngineHost {
	const timers = options.timers ?? nodeTimers;
	let running: Promise<Transport> | undefined;
	let stopRunning: (() => void) | undefined;
	let activeEngine: Transport | undefined;
	let idleTimer: unknown;
	let disposed = false;

	const clearIdle = () => {
		if (idleTimer !== undefined) timers.clearTimeout(idleTimer);
		idleTimer = undefined;
	};
	const armIdle = () => {
		clearIdle();
		idleTimer = timers.setTimeout(() => stopRunning?.(), options.idleMs);
	};

	async function launch(): Promise<Transport> {
		const worker = await options.start();
		if (disposed) {
			worker.terminate();
			throw new Error('The engine host is disposed.');
		}
		const inner = createWorkerTransport(worker);
		let callerCloseHandler: (() => void) | undefined;
		let engineClosed = false;
		const forget = () => {
			clearIdle();
			if (activeEngine === inner) {
				running = undefined;
				activeEngine = undefined;
				stopRunning = undefined;
			}
		};
		// The host needs the close signal too, and a transport has one close handler.
		inner.onClose(() => {
			engineClosed = true;
			forget();
			callerCloseHandler?.();
		});
		activeEngine = inner;
		stopRunning = () => inner.close();
		return {
			send: (message) => inner.send(message),
			onMessage: (handler) => inner.onMessage(handler),
			onClose(handler) {
				callerCloseHandler = handler;
				if (engineClosed) handler();
			},
			close: () => inner.close(),
		};
	}

	return {
		async use() {
			if (disposed) throw new Error('The engine host is disposed.');
			if (!running) {
				const attempt = launch();
				running = attempt;
				attempt.catch(() => {
					if (running === attempt) running = undefined;
				});
			}
			let transport = await running;
			if (disposed) throw new Error('The engine host is disposed.');
			if (activeEngine === undefined || running === undefined) {
				// The engine closed while this call waited. Start again once.
				const attempt = launch();
				running = attempt;
				attempt.catch(() => {
					if (running === attempt) running = undefined;
				});
				transport = await attempt;
				if (disposed) throw new Error('The engine host is disposed.');
			}
			if (activeEngine !== undefined) armIdle();
			return transport;
		},
		touch() {
			if (running && stopRunning) armIdle();
		},
		dispose() {
			disposed = true;
			clearIdle();
			stopRunning?.();
		},
	};
}
