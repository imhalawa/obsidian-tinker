import { clearTimeout, setTimeout } from 'node:timers';
import type { Transport } from '../client';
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
	 * Marks activity so the idle stop waits longer. Does nothing while stopped. Callers must call
	 * it on each request and each response, and nothing else.
	 */
	touch(): void;
	dispose(): void;
}

const nodeTimers: EngineTimers = { setTimeout, clearTimeout };

function isTransport(engine: StartedEngine): engine is Transport {
	return 'send' in engine;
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
			if (activeEngine === inner) {
				running = undefined;
				activeEngine = undefined;
				stopRunning = undefined;
			}
		};
		// The host needs the close signal too, and a transport has one close handler.
		inner.onClose(() => {
			engineClosed = true;
			if (!deliberate) recordCrash();
			forget();
			notify();
		});
		activeEngine = inner;
		stopRunning = () => {
			deliberate = true;
			inner.close();
		};
		return {
			send: (message) => inner.send(message),
			onMessage: (handler) => inner.onMessage(handler),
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
					armIdle();
					return transport;
				}
				if (running === undefined) {
					// The engine closed while this call waited. Start again once.
					if (retried) return transport;
					retried = true;
				}
				// Otherwise another caller already started a newer engine. Wait for that one.
			}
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
