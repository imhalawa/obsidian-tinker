import { describe, expect, it } from 'vitest';
import { createLspClient, type Transport } from '../../../../src/features/lsp/client';
import {
	createEngineHost,
	EngineUnavailableError,
	type EngineTimers,
} from '../../../../src/features/lsp/engine';
import { FakeWorker } from './fake-worker';

class FakeTransport implements Transport {
	readonly sent: string[] = [];
	closes = 0;
	private closeHandler: (() => void) | undefined;
	send(message: string) {
		this.sent.push(message);
	}
	onMessage() {
		// Not needed here.
	}
	onClose(handler: () => void) {
		this.closeHandler = handler;
	}
	close() {
		this.closes += 1;
		this.closeHandler?.();
	}
	crash() {
		this.closeHandler?.();
	}
}

/** Answers shutdown, and ends by itself once it is told to exit, as a language server does. */
class ExitingTransport extends FakeTransport {
	private messageHandler: ((message: string) => void) | undefined;
	override onMessage(handler?: (message: string) => void) {
		this.messageHandler = handler;
	}
	override send(message: string) {
		const { id, method } = JSON.parse(message) as { id?: number; method: string };
		if (method === 'shutdown') {
			this.messageHandler?.(JSON.stringify({ jsonrpc: '2.0', id, result: null }));
		}
		if (method === 'exit') this.crash();
	}
}

function fakeClock() {
	let now = 0;
	const pending = new Map<number, { at: number; run: () => void }>();
	let nextId = 1;
	const timers: EngineTimers = {
		setTimeout(run, ms) {
			const id = nextId++;
			pending.set(id, { at: now + ms, run });
			return id;
		},
		clearTimeout(handle) {
			pending.delete(handle as number);
		},
	};
	return {
		timers,
		now: () => now,
		advance(ms: number) {
			now += ms;
			for (const [id, timer] of [...pending]) {
				if (timer.at <= now) {
					pending.delete(id);
					timer.run();
				}
			}
		},
	};
}

function setup() {
	const transports: FakeTransport[] = [];
	const clock = fakeClock();
	const host = createEngineHost({
		start: () => {
			const transport = new FakeTransport();
			transports.push(transport);
			return transport;
		},
		idleMs: 1000,
		requestTimeoutMs: 1000,
		timers: clock.timers,
		now: clock.now,
		crashLimit: { crashes: 2, withinMs: 60_000 },
	});
	return { host, transports, clock };
}

describe('createEngineHost with a transport', () => {
	it('uses a transport that start returns', async () => {
		const { host, transports } = setup();
		const transport = await host.use();
		transport.send('hello');
		expect(transports[0]?.sent).toEqual(['hello']);
	});

	it('closes the transport after idleMs without activity', async () => {
		const { host, transports, clock } = setup();
		await host.use();
		clock.advance(1000);
		expect(transports[0]?.closes).toBe(1);
	});

	it('closes the transport on dispose', async () => {
		const { host, transports } = setup();
		await host.use();
		host.dispose();
		expect(transports[0]?.closes).toBe(1);
	});

	it('starts a new engine when the one start returned is already closed', async () => {
		class ClosedTransport extends FakeTransport {
			override onClose(handler: () => void) {
				handler();
			}
		}
		const healthy = new FakeTransport();
		const engines = [new ClosedTransport(), healthy];
		const host = createEngineHost({
			start: () => engines.shift() ?? healthy,
			idleMs: 1000,
			requestTimeoutMs: 1000,
			timers: fakeClock().timers,
		});
		(await host.use()).send('hello');
		expect(healthy.sent).toEqual(['hello']);
		host.dispose();
	});

	it('closes a transport that finishes starting after dispose', async () => {
		const transport = new FakeTransport();
		let release: (value: FakeTransport) => void = () => undefined;
		const host = createEngineHost({
			start: () => new Promise<FakeTransport>((resolve) => (release = resolve)),
			idleMs: 1000,
			requestTimeoutMs: 1000,
		});
		const pending = host.use();
		host.dispose();
		release(transport);
		await expect(pending).rejects.toThrow('disposed');
		expect(transport.closes).toBe(1);
	});

	it('still takes a Worker', async () => {
		const worker = new FakeWorker();
		const host = createEngineHost({
			start: () => worker,
			idleMs: 1000,
			requestTimeoutMs: 1000,
		});
		(await host.use()).send('x');
		expect(worker.posted).toEqual(['x']);
		host.dispose();
	});
});

describe('createEngineHost crash limit', () => {
	it('restarts after one crash', async () => {
		const { host, transports } = setup();
		await host.use();
		transports[0]?.crash();
		await host.use();
		expect(transports).toHaveLength(2);
	});

	it('refuses with EngineUnavailableError after two crashes within the window', async () => {
		const { host, transports, clock } = setup();
		await host.use();
		transports[0]?.crash();
		clock.advance(10_000);
		await host.use();
		transports[1]?.crash();
		await expect(host.use()).rejects.toBeInstanceOf(EngineUnavailableError);
		expect(transports).toHaveLength(2);
	});

	it('starts again once the first of the two crashes is older than the window', async () => {
		const { host, transports, clock } = setup();
		await host.use();
		transports[0]?.crash();
		clock.advance(10_000);
		await host.use();
		transports[1]?.crash();
		clock.advance(49_999);
		await expect(host.use()).rejects.toBeInstanceOf(EngineUnavailableError);
		clock.advance(1);
		await host.use();
		expect(transports).toHaveLength(3);
	});

	it('does not count crashes spread over more than the window', async () => {
		const { host, transports, clock } = setup();
		await host.use();
		transports[0]?.crash();
		clock.advance(61_000);
		await host.use();
		transports[1]?.crash();
		await host.use();
		expect(transports).toHaveLength(3);
	});

	it('does not count an idle stop as a crash', async () => {
		const { host, transports, clock } = setup();
		for (let round = 0; round < 3; round++) {
			await host.use();
			clock.advance(1000);
		}
		await host.use();
		expect(transports).toHaveLength(4);
	});

	it('does not count a close made by the caller as a crash', async () => {
		const { host, transports } = setup();
		for (let round = 0; round < 3; round++) {
			(await host.use()).close();
		}
		await host.use();
		expect(transports).toHaveLength(4);
	});

	it('does not count an engine that exits after the client told it to as a crash', async () => {
		let starts = 0;
		const host = createEngineHost({
			start: () => {
				starts += 1;
				return new ExitingTransport();
			},
			idleMs: 1000,
			requestTimeoutMs: 1000,
			timers: fakeClock().timers,
			crashLimit: { crashes: 2, withinMs: 60_000 },
		});
		for (let round = 0; round < 2; round++) {
			await createLspClient(await host.use()).shutdown();
		}
		await host.use();
		expect(starts).toBe(3);
	});

	it('counts two failed starts as crashes', async () => {
		let attempts = 0;
		const host = createEngineHost({
			start: () => {
				attempts += 1;
				throw new Error('cannot start');
			},
			idleMs: 1000,
			requestTimeoutMs: 1000,
			crashLimit: { crashes: 2, withinMs: 60_000 },
		});
		await expect(host.use()).rejects.toThrow('cannot start');
		await expect(host.use()).rejects.toThrow('cannot start');
		await expect(host.use()).rejects.toBeInstanceOf(EngineUnavailableError);
		expect(attempts).toBe(2);
	});

	it('has no limit unless asked', async () => {
		const workers: FakeWorker[] = [];
		const host = createEngineHost({
			start: () => {
				const worker = new FakeWorker();
				workers.push(worker);
				return worker;
			},
			idleMs: 1000,
			requestTimeoutMs: 1000,
		});
		for (let round = 0; round < 4; round++) {
			await host.use();
			workers[round]?.emit('error', {});
		}
		await host.use();
		expect(workers).toHaveLength(5);
	});
});
