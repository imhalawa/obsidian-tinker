import { describe, expect, it } from 'vitest';
import { createWorkerTransport } from '../../../../src/features/lsp/engine';
import { FakeWorker } from './fake-worker';

function setup() {
	const worker = new FakeWorker();
	const transport = createWorkerTransport(worker);
	const received: string[] = [];
	let closes = 0;
	transport.onMessage((message) => received.push(message));
	transport.onClose(() => (closes += 1));
	return { worker, transport, received, closes: () => closes };
}

describe('createWorkerTransport', () => {
	it('posts sent messages to the worker', () => {
		const { worker, transport } = setup();
		transport.send('{"id":1}');
		expect(worker.posted).toEqual(['{"id":1}']);
	});

	it('hands string messages from the worker to the handler', () => {
		const { worker, received } = setup();
		worker.emit('message', { data: '{"id":2}' });
		expect(received).toEqual(['{"id":2}']);
	});

	it.each([[{ a: 1 }], [42], [null], [new ArrayBuffer(2)]])(
		'ignores a message that is not a string: %j',
		(data) => {
			const { worker, received } = setup();
			worker.emit('message', { data });
			expect(received).toEqual([]);
		},
	);

	it.each(['error', 'messageerror'] as const)('closes and terminates on %s', (name) => {
		const { worker, closes } = setup();
		worker.emit(name, {});
		expect(closes()).toBe(1);
		expect(worker.terminated).toBe(1);
		expect(worker.listenerCount()).toBe(0);
	});

	it('terminates, removes listeners and reports close on close()', () => {
		const { worker, transport, closes } = setup();
		transport.close();
		expect(worker.terminated).toBe(1);
		expect(worker.listenerCount()).toBe(0);
		expect(closes()).toBe(1);
	});

	it('closes only once', () => {
		const { worker, transport, closes } = setup();
		transport.close();
		transport.close();
		worker.emit('error', {});
		expect(worker.terminated).toBe(1);
		expect(closes()).toBe(1);
	});

	it('does not post after close, and throws so the caller knows', () => {
		const { worker, transport } = setup();
		transport.close();
		expect(() => transport.send('late')).toThrow('The engine is closed');
		expect(worker.posted).toEqual([]);
	});

	it('makes a client request fail at once when the engine is closed', async () => {
		const { createLspClient } = await import('../../../../src/features/lsp/client');
		const worker = new FakeWorker();
		const transport = createWorkerTransport(worker);
		const client = createLspClient(transport, { requestTimeoutMs: 60_000 });
		worker.emit('error', {});
		await expect(client.request('textDocument/hover', {})).rejects.toThrow();
		expect(worker.posted).toEqual([]);
	});

	it('reports a close that happened before the handler was set', () => {
		const worker = new FakeWorker();
		const transport = createWorkerTransport(worker);
		worker.emit('error', {});
		let closes = 0;
		transport.onClose(() => (closes += 1));
		expect(closes).toBe(1);
	});

	it('buffers messages that arrive before the handler and flushes them in order', () => {
		const worker = new FakeWorker();
		const transport = createWorkerTransport(worker);
		worker.emit('message', { data: 'a' });
		worker.emit('message', { data: 'b' });
		const received: string[] = [];
		transport.onMessage((message) => received.push(message));
		worker.emit('message', { data: 'c' });
		expect(received).toEqual(['a', 'b', 'c']);
	});

	it('closes the transport when the buffered messages pass the limit', () => {
		const worker = new FakeWorker();
		const transport = createWorkerTransport(worker, { maxBufferedChars: 4 });
		let closes = 0;
		transport.onClose(() => (closes += 1));
		worker.emit('message', { data: 'abc' });
		worker.emit('message', { data: 'de' });
		expect(closes).toBe(1);
		expect(worker.terminated).toBe(1);
	});

	it('drops the buffer after an overflow', () => {
		const worker = new FakeWorker();
		const transport = createWorkerTransport(worker, { maxBufferedChars: 4 });
		worker.emit('message', { data: 'abc' });
		worker.emit('message', { data: 'de' });
		const received: string[] = [];
		transport.onMessage((message) => received.push(message));
		expect(received).toEqual([]);
	});
});
