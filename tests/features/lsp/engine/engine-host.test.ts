import { describe, expect, it } from 'vitest';
import { createLspClient } from '../../../../src/features/lsp/client';
import { createEngineHost, type EngineTimers } from '../../../../src/features/lsp/engine';
import { FakeWorker } from './fake-worker';

function fakeTimers() {
	const pending = new Map<number, { at: number; run: () => void }>();
	let now = 0;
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

/** Crashes the worker after the host built its transport and before the caller resumes. */
function crashSoon(worker: FakeWorker) {
	void Promise.resolve()
		.then(() => undefined)
		.then(() => worker.emit('error', {}));
}

function setup(idleMs = 1000, requestTimeoutMs = 60_000) {
	const workers: FakeWorker[] = [];
	const clock = fakeTimers();
	const host = createEngineHost({
		start: () => {
			const worker = new FakeWorker();
			workers.push(worker);
			return worker;
		},
		idleMs,
		requestTimeoutMs,
		timers: clock.timers,
	});
	return { host, workers, clock };
}

describe('createEngineHost', () => {
	it('does not start before first use', () => {
		const { workers } = setup();
		expect(workers).toHaveLength(0);
	});

	it('starts on first use and shares one transport for concurrent callers', async () => {
		const { host, workers } = setup();
		const [first, second] = await Promise.all([host.use(), host.use()]);
		expect(first).toBe(second);
		expect(workers).toHaveLength(1);
	});

	it('waits for an asynchronous start', async () => {
		const worker = new FakeWorker();
		const host = createEngineHost({
			start: () => Promise.resolve(worker),
			idleMs: 1000,
			requestTimeoutMs: 60_000,
			timers: fakeTimers().timers,
		});
		const transport = await host.use();
		transport.send('hello');
		expect(worker.posted).toEqual(['hello']);
	});

	it('restarts on the next use after a crash', async () => {
		const { host, workers } = setup();
		const first = await host.use();
		workers[0]?.emit('error', {});
		const second = await host.use();
		expect(second).not.toBe(first);
		expect(workers).toHaveLength(2);
	});

	it('still tells the caller about a crash', async () => {
		const { host, workers } = setup();
		const transport = await host.use();
		let closes = 0;
		transport.onClose(() => (closes += 1));
		workers[0]?.emit('error', {});
		expect(closes).toBe(1);
	});

	it('stops after idleMs without activity', async () => {
		const { host, workers, clock } = setup(1000);
		await host.use();
		clock.advance(999);
		expect(workers[0]?.terminated).toBe(0);
		clock.advance(1);
		expect(workers[0]?.terminated).toBe(1);
	});

	it('touch restarts the idle wait', async () => {
		const { host, workers, clock } = setup(1000);
		await host.use();
		clock.advance(800);
		host.touch();
		clock.advance(800);
		expect(workers[0]?.terminated).toBe(0);
		clock.advance(200);
		expect(workers[0]?.terminated).toBe(1);
	});

	it('each use counts as activity', async () => {
		const { host, workers, clock } = setup(1000);
		await host.use();
		clock.advance(800);
		await host.use();
		clock.advance(800);
		expect(workers[0]?.terminated).toBe(0);
	});

	it('starts a new engine on use after an idle stop', async () => {
		const { host, workers, clock } = setup(1000);
		await host.use();
		clock.advance(1000);
		await host.use();
		expect(workers).toHaveLength(2);
	});

	it('touch does nothing while stopped', () => {
		const { host, workers } = setup();
		host.touch();
		expect(workers).toHaveLength(0);
	});

	it('stops on dispose and cancels the idle timer', async () => {
		const { host, workers, clock } = setup(1000);
		await host.use();
		host.dispose();
		clock.advance(5000);
		expect(workers[0]?.terminated).toBe(1);
	});

	it('refuses use after dispose', async () => {
		const { host } = setup();
		host.dispose();
		await expect(host.use()).rejects.toThrow('disposed');
	});

	it('terminates a worker that finishes starting after dispose', async () => {
		const worker = new FakeWorker();
		let release: (value: FakeWorker) => void = () => undefined;
		const host = createEngineHost({
			start: () => new Promise<FakeWorker>((resolve) => (release = resolve)),
			idleMs: 1000,
			requestTimeoutMs: 60_000,
			timers: fakeTimers().timers,
		});
		const pending = host.use();
		host.dispose();
		release(worker);
		await expect(pending).rejects.toThrow('disposed');
		expect(worker.terminated).toBe(1);
	});

	it('retries after a failed start', async () => {
		let attempts = 0;
		const host = createEngineHost({
			start: () => {
				attempts += 1;
				if (attempts === 1) throw new Error('no worker');
				return new FakeWorker();
			},
			idleMs: 1000,
			requestTimeoutMs: 60_000,
			timers: fakeTimers().timers,
		});
		await expect(host.use()).rejects.toThrow('no worker');
		await expect(host.use()).resolves.toBeDefined();
	});

	it('tells a late close handler that the engine already closed', async () => {
		const { host, workers } = setup();
		const transport = await host.use();
		workers[0]?.emit('error', {});
		let closes = 0;
		transport.onClose(() => (closes += 1));
		expect(closes).toBe(1);
	});

	it('refuses a use that was waiting for the start when the host is disposed', async () => {
		const worker = new FakeWorker();
		let release: (value: FakeWorker) => void = () => undefined;
		const host = createEngineHost({
			start: () => new Promise<FakeWorker>((resolve) => (release = resolve)),
			idleMs: 1000,
			requestTimeoutMs: 60_000,
			timers: fakeTimers().timers,
		});
		const second = host.use();
		const first = host.use();
		release(worker);
		await Promise.resolve();
		host.dispose();
		await expect(first).rejects.toThrow('The engine host is disposed.');
		await expect(second).rejects.toThrow('The engine host is disposed.');
	});

	it('starts again once when the engine closed before the use resumed', async () => {
		const workers: FakeWorker[] = [];
		const host = createEngineHost({
			start: () => {
				const worker = new FakeWorker();
				workers.push(worker);
				// The first engine crashes right after it starts.
				if (workers.length === 1) crashSoon(worker);
				return Promise.resolve(worker);
			},
			idleMs: 1000,
			requestTimeoutMs: 60_000,
			timers: fakeTimers().timers,
		});
		const transport = await host.use();
		expect(workers).toHaveLength(2);
		transport.send('x');
		expect(workers[1]?.posted).toEqual(['x']);
	});

	it('does not arm the idle timer for an engine that already closed', async () => {
		const workers: FakeWorker[] = [];
		const clock = fakeTimers();
		const host = createEngineHost({
			start: () => {
				const worker = new FakeWorker();
				workers.push(worker);
				crashSoon(worker);
				return Promise.resolve(worker);
			},
			idleMs: 1000,
			requestTimeoutMs: 60_000,
			timers: clock.timers,
		});
		await expect(host.use()).rejects.toThrow('closed right after');
		clock.advance(1000);
		// No idle timer was armed for either closed engine.
		expect(workers[0]?.terminated).toBe(1);
		expect(workers[1]?.terminated).toBe(1);
	});

	it('starts one extra engine when several callers wait on an engine that closes', async () => {
		const workers: FakeWorker[] = [];
		const host = createEngineHost({
			start: () => {
				const worker = new FakeWorker();
				workers.push(worker);
				if (workers.length === 1) crashSoon(worker);
				return Promise.resolve(worker);
			},
			idleMs: 1000,
			requestTimeoutMs: 60_000,
			timers: fakeTimers().timers,
		});
		const [first, second] = await Promise.all([host.use(), host.use()]);
		expect(first).toBe(second);
		expect(workers).toHaveLength(2);
		expect(workers.map((worker) => worker.terminated)).toEqual([1, 0]);
	});

	it('calls the close handler of one engine only once', async () => {
		const { host, workers } = setup();
		const transport = await host.use();
		let closes = 0;
		const handler = () => (closes += 1);
		transport.onClose(handler);
		workers[0]?.emit('error', {});
		transport.onClose(handler);
		expect(closes).toBe(1);
	});

	it('starts at most two engines for three callers when every engine crashes early', async () => {
		const workers: FakeWorker[] = [];
		const host = createEngineHost({
			start: () => {
				const worker = new FakeWorker();
				workers.push(worker);
				crashSoon(worker);
				return Promise.resolve(worker);
			},
			idleMs: 1000,
			requestTimeoutMs: 60_000,
			timers: fakeTimers().timers,
		});
		const results = await Promise.allSettled([host.use(), host.use(), host.use()]);
		expect(results.map((result) => result.status)).toEqual([
			'rejected',
			'rejected',
			'rejected',
		]);
		expect(workers).toHaveLength(2);
	});

	it('does not stop the engine while a request waits for its response', async () => {
		const { host, workers, clock } = setup(1000);
		const transport = await host.use();
		transport.send('{"jsonrpc":"2.0","id":1,"method":"slow"}');
		clock.advance(5000);
		expect(workers[0]?.terminated).toBe(0);
	});

	it('counts idle time from the last response when no request is left', async () => {
		const { host, workers, clock } = setup(1000);
		const transport = await host.use();
		transport.onMessage(() => undefined);
		transport.send('{"jsonrpc":"2.0","id":1,"method":"slow"}');
		clock.advance(5000);
		workers[0]?.emit('message', { data: '{"jsonrpc":"2.0","id":1,"result":null}' });
		clock.advance(999);
		expect(workers[0]?.terminated).toBe(0);
		clock.advance(1);
		expect(workers[0]?.terminated).toBe(1);
	});

	it('waits for every outstanding request', async () => {
		const { host, workers, clock } = setup(1000);
		const transport = await host.use();
		transport.onMessage(() => undefined);
		transport.send('{"jsonrpc":"2.0","id":1,"method":"a"}');
		transport.send('{"jsonrpc":"2.0","id":2,"method":"b"}');
		workers[0]?.emit('message', { data: '{"jsonrpc":"2.0","id":1,"result":null}' });
		clock.advance(5000);
		expect(workers[0]?.terminated).toBe(0);
		workers[0]?.emit('message', { data: '{"jsonrpc":"2.0","id":2,"error":{}}' });
		clock.advance(1000);
		expect(workers[0]?.terminated).toBe(1);
	});

	it('restarts the idle wait when a notification is sent', async () => {
		const { host, workers, clock } = setup(1000);
		const transport = await host.use();
		clock.advance(800);
		transport.send('{"jsonrpc":"2.0","method":"textDocument/didChange"}');
		clock.advance(800);
		expect(workers[0]?.terminated).toBe(0);
		clock.advance(200);
		expect(workers[0]?.terminated).toBe(1);
	});

	it('restarts the idle wait when a notification arrives', async () => {
		const { host, workers, clock } = setup(1000);
		const transport = await host.use();
		transport.onMessage(() => undefined);
		clock.advance(800);
		workers[0]?.emit('message', { data: '{"jsonrpc":"2.0","method":"window/logMessage"}' });
		clock.advance(800);
		expect(workers[0]?.terminated).toBe(0);
		clock.advance(200);
		expect(workers[0]?.terminated).toBe(1);
	});

	it('still hands every message to the caller handler', async () => {
		const { host, workers } = setup();
		const transport = await host.use();
		const received: string[] = [];
		transport.onMessage((message) => received.push(message));
		workers[0]?.emit('message', { data: 'not json' });
		workers[0]?.emit('message', { data: '{"id":1,"result":1}' });
		expect(received).toEqual(['not json', '{"id":1,"result":1}']);
	});

	it('forgets outstanding requests when the engine restarts', async () => {
		const { host, workers, clock } = setup(1000);
		const first = await host.use();
		first.send('{"jsonrpc":"2.0","id":1,"method":"slow"}');
		workers[0]?.emit('error', {});
		await host.use();
		clock.advance(1000);
		expect(workers[1]?.terminated).toBe(1);
	});

	it.each([
		['no result or error', '{"jsonrpc":"2.0","id":1}'],
		['both result and error', '{"jsonrpc":"2.0","id":1,"result":null,"error":{}}'],
		['no jsonrpc version', '{"id":1,"result":null}'],
		['a wrong jsonrpc version', '{"jsonrpc":"1.0","id":1,"result":null}'],
	])('keeps waiting when a response has %s', async (_name, malformed) => {
		const { host, workers, clock } = setup(1000);
		const transport = await host.use();
		transport.onMessage(() => undefined);
		transport.send('{"jsonrpc":"2.0","id":1,"method":"slow"}');
		workers[0]?.emit('message', { data: malformed });
		clock.advance(5000);
		expect(workers[0]?.terminated).toBe(0);
	});

	it('gives up on a request after requestTimeoutMs and then stops when idle', async () => {
		const { host, workers, clock } = setup(1000, 300);
		const transport = await host.use();
		transport.send('{"jsonrpc":"2.0","id":1,"method":"slow"}');
		clock.advance(299);
		expect(workers[0]?.terminated).toBe(0);
		clock.advance(1);
		clock.advance(999);
		expect(workers[0]?.terminated).toBe(0);
		clock.advance(1);
		expect(workers[0]?.terminated).toBe(1);
	});

	it('stops an engine whose request the client gave up on', async () => {
		const { host, workers, clock } = setup(1000, 20);
		const transport = await host.use();
		const client = createLspClient(transport, { requestTimeoutMs: 20 });
		await expect(client.request('slow', {})).rejects.toThrow('timed out');
		clock.advance(20);
		clock.advance(1000);
		expect(workers[0]?.terminated).toBe(1);
	});
});
