import { clearTimeout, setTimeout } from 'node:timers';
import { isResponse, type Transport } from '../client';
import { createWorkerTransport, type WorkerLike } from './worker-transport';

export interface EngineTimers {
	setTimeout(run: () => void, ms: number): unknown;
	clearTimeout(handle: unknown): void;
}

/** Too many crashes in a short time. Callers fall back to words from the note. */
export class EngineUnavailableError extends Error {
	constructor() {
		super('The engine keeps stopping, so it is not started again for now.');
		this.name = 'EngineUnavailableError';
	}
}

export interface CrashLimit {
	/** This many crashes within the window make use() reject. */
	crashes: number;
	withinMs: number;
}

/** What an engine can be: a Worker, or a transport that owns its own process. */
export type StartedEngine = WorkerLike | Transport;

export interface EngineHostOptions {
	start: () => StartedEngine | Promise<StartedEngine>;
	/** Stop the engine after this long without use or touch. */
	idleMs: number;
	/**
	 * How long the client waits for a response, at most. The host stops counting a request
	 * after this long, because the client has given up on it by then.
	 */
	requestTimeoutMs: number;
	timers?: EngineTimers;
	/** Without it the engine is restarted after every crash. */
	crashLimit?: CrashLimit;
	/** The clock for the crash limit. */
	now?: () => number;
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

function isTransport(engine: StartedEngine): engine is Transport {
	return 'send' in engine;
}

type RequestId = string | number;

function isRequestId(value: unknown): value is RequestId {
	return typeof value === 'string' || typeof value === 'number';
}

function parse(message: string): unknown {
	try {
		return JSON.parse(message);
	} catch {
		return undefined;
	}
}

/** The id of a request the client sent, or undefined for anything else. */
function requestIdOf(message: string): RequestId | undefined {
	const parsed = parse(message);
	if (typeof parsed !== 'object' || parsed === null) return undefined;
	if (!('method' in parsed) || !('id' in parsed)) return undefined;
	return isRequestId(parsed.id) ? parsed.id : undefined;
}

/** Whether the client is telling the engine to end. */
function isExitNotification(message: string): boolean {
	const parsed = parse(message);
	if (typeof parsed !== 'object' || parsed === null || 'id' in parsed) return false;
	return 'method' in parsed && parsed.method === 'exit';
}

/** The id of a response the client accepts, or undefined for anything else. */
function responseIdOf(message: string): RequestId | undefined {
	const parsed = parse(message);
	if (!isResponse(parsed)) return undefined;
	return isRequestId(parsed.id) ? parsed.id : undefined;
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
	/** Requests sent to the active engine that have no response yet, with their expiry timers. */
	const outstanding = new Map<RequestId, unknown>();
	let crashTimes: number[] = [];
	const now = options.now ?? Date.now;

	const recordCrash = () => {
		crashTimes.push(now());
	};
	const isCrashing = () => {
		const limit = options.crashLimit;
		if (!limit) return false;
		crashTimes = crashTimes.filter((time) => now() - time < limit.withinMs);
		return crashTimes.length >= limit.crashes;
	};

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

	const release = (id: RequestId) => {
		if (!outstanding.has(id)) return;
		timers.clearTimeout(outstanding.get(id));
		outstanding.delete(id);
	};
	const releaseAll = () => {
		for (const handle of outstanding.values()) timers.clearTimeout(handle);
		outstanding.clear();
	};

	async function launch(): Promise<Transport> {
		const engine = await options.start();
		if (disposed) {
			if (isTransport(engine)) engine.close();
			else engine.terminate();
			throw new Error('The engine host is disposed.');
		}
		const inner = isTransport(engine) ? engine : createWorkerTransport(engine);
		// A stop the host or the caller asked for is not a crash.
		let deliberate = false;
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
			releaseAll();
			if (activeEngine === inner) {
				running = undefined;
				activeEngine = undefined;
				stopRunning = undefined;
			}
		};
		// Set before subscribing: an already closed transport reports the close at once.
		activeEngine = inner;
		stopRunning = () => {
			deliberate = true;
			inner.close();
		};
		// The host needs the close signal too, and a transport has one close handler.
		inner.onClose(() => {
			engineClosed = true;
			if (!deliberate) recordCrash();
			forget();
			notify();
		});
		return {
			send(message) {
				// Before the send: the engine may close while it is being told to.
				if (isExitNotification(message)) deliberate = true;
				inner.send(message);
				const id = requestIdOf(message);
				if (id !== undefined && activeEngine === inner) {
					release(id);
					// The client drops a request after its timeout, and no response will release it.
					outstanding.set(
						id,
						timers.setTimeout(() => {
							outstanding.delete(id);
							if (activeEngine === inner) refreshIdle();
						}, options.requestTimeoutMs),
					);
				}
				if (activeEngine === inner) refreshIdle();
			},
			onMessage: (handler) =>
				inner.onMessage((message) => {
					const id = responseIdOf(message);
					if (id !== undefined) release(id);
					if (activeEngine === inner) refreshIdle();
					handler(message);
				}),
			onClose(handler) {
				callerCloseHandler = handler;
				if (engineClosed) notify();
			},
			close() {
				deliberate = true;
				inner.close();
			},
		};
	}

	function begin(): Promise<Transport> {
		const attempt = launch();
		running = attempt;
		attempt.catch(() => {
			if (running === attempt) running = undefined;
			if (!disposed) recordCrash();
		});
		return attempt;
	}

	return {
		async use() {
			let retried = false;
			for (;;) {
				if (disposed) throw new Error('The engine host is disposed.');
				if (running === undefined && isCrashing()) throw new EngineUnavailableError();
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
