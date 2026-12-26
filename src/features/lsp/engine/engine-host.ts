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
	 * Marks activity so the idle stop waits longer. Does nothing while stopped. The transport
	 * from use() already counts its own traffic, so this is for other activity.
	 */
	touch(): void;
	dispose(): void;
}

const nodeTimers: EngineTimers = { setTimeout, clearTimeout };

type RequestId = string | number;

interface Traffic {
	id?: RequestId;
	hasMethod: boolean;
}

/** Reads the JSON-RPC shape of a message. Returns undefined for anything else. */
function readTraffic(message: string): Traffic | undefined {
	let parsed: unknown;
	try {
		parsed = JSON.parse(message);
	} catch {
		return undefined;
	}
	if (typeof parsed !== 'object' || parsed === null) return undefined;
	const hasMethod = 'method' in parsed;
	if ('id' in parsed && (typeof parsed.id === 'string' || typeof parsed.id === 'number'))
		return { id: parsed.id, hasMethod };
	return { hasMethod };
}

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
	/** Requests sent to the active engine that have no response yet. */
	const outstanding = new Set<RequestId>();

	const clearIdle = () => {
		if (idleTimer !== undefined) timers.clearTimeout(idleTimer);
		idleTimer = undefined;
	};
	const armIdle = () => {
		clearIdle();
		idleTimer = timers.setTimeout(() => stopRunning?.(), options.idleMs);
	};
	/** The idle countdown runs only while no request waits for a response. */
	const refreshIdle = () => {
		if (outstanding.size === 0) armIdle();
		else clearIdle();
	};

	async function launch(): Promise<Transport> {
		const worker = await options.start();
		if (disposed) {
			worker.terminate();
			throw new Error('The engine host is disposed.');
		}
		const inner = createWorkerTransport(worker);
		let callerCloseHandler: (() => void) | undefined;
		let notifiedHandler: (() => void) | undefined;
		let engineClosed = false;
		const notify = () => {
			if (!callerCloseHandler || callerCloseHandler === notifiedHandler) return;
			notifiedHandler = callerCloseHandler;
			callerCloseHandler();
		};
		const forget = () => {
			clearIdle();
			outstanding.clear();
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
			notify();
		});
		activeEngine = inner;
		stopRunning = () => inner.close();
		return {
			send(message) {
				inner.send(message);
				const traffic = readTraffic(message);
				if (traffic?.id !== undefined && traffic.hasMethod) outstanding.add(traffic.id);
				if (activeEngine === inner) refreshIdle();
			},
			onMessage: (handler) =>
				inner.onMessage((message) => {
					const traffic = readTraffic(message);
					if (traffic?.id !== undefined && !traffic.hasMethod)
						outstanding.delete(traffic.id);
					if (activeEngine === inner) refreshIdle();
					handler(message);
				}),
			onClose(handler) {
				callerCloseHandler = handler;
				if (engineClosed) notify();
			},
			close: () => inner.close(),
		};
	}

	function begin(): Promise<Transport> {
		const attempt = launch();
		running = attempt;
		attempt.catch(() => {
			if (running === attempt) running = undefined;
		});
		return attempt;
	}

	return {
		async use() {
			let retried = false;
			for (;;) {
				if (disposed) throw new Error('The engine host is disposed.');
				const current = running ?? begin();
				const transport = await current;
				if (disposed) throw new Error('The engine host is disposed.');
				if (running === current && activeEngine !== undefined) {
					refreshIdle();
					return transport;
				}
				// The engine this call waited for closed. Whether this call starts the next one or
				// joins a replacement another caller started, it gets one retry in total.
				if (retried) throw new Error('The engine closed right after it started, twice.');
				retried = true;
			}
		},
		touch() {
			if (running && stopRunning) refreshIdle();
		},
		dispose() {
			disposed = true;
			clearIdle();
			stopRunning?.();
		},
	};
}
