import { PassThrough, Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { createStdioTransport } from '../../../../src/features/lsp/client';

function frame(body: string) {
	return Buffer.concat([
		Buffer.from(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n`),
		Buffer.from(body),
	]);
}

function setup() {
	const incoming = new PassThrough();
	const outgoing = new PassThrough();
	const transport = createStdioTransport(incoming, outgoing);
	const received: string[] = [];
	transport.onMessage((message) => received.push(message));
	return { incoming, outgoing, transport, received };
}

describe('createStdioTransport', () => {
	it('writes a message with a byte-length header', () => {
		const { outgoing, transport } = setup();
		transport.send('{"a":"é"}');
		expect(String(outgoing.read())).toBe('Content-Length: 10\r\n\r\n{"a":"é"}');
	});

	it('delivers one framed message', () => {
		const { incoming, received } = setup();
		incoming.write(frame('{"a":1}'));
		expect(received).toEqual(['{"a":1}']);
	});

	it('delivers two messages that arrive in one chunk', () => {
		const { incoming, received } = setup();
		incoming.write(Buffer.concat([frame('{"a":1}'), frame('{"b":2}')]));
		expect(received).toEqual(['{"a":1}', '{"b":2}']);
	});

	it.each([3, 10, 20, 25])('delivers a message split at byte %i', (splitAt) => {
		const { incoming, received } = setup();
		const bytes = frame('{"a":"hello"}');
		incoming.write(bytes.subarray(0, splitAt));
		expect(received).toEqual([]);
		incoming.write(bytes.subarray(splitAt));
		expect(received).toEqual(['{"a":"hello"}']);
	});

	it('delivers a message with multi-byte text split inside a character', () => {
		const { incoming, received } = setup();
		const body = '{"a":"héllo 日本 😀"}';
		const bytes = frame(body);
		const middleOfEmoji = bytes.length - 4;
		incoming.write(bytes.subarray(0, middleOfEmoji));
		incoming.write(bytes.subarray(middleOfEmoji));
		expect(received).toEqual([body]);
	});

	it('accepts a lowercase header name and a content type header', () => {
		const { incoming, received } = setup();
		incoming.write(
			'Content-Type: application/vscode-jsonrpc; charset=utf-8\r\ncontent-length: 2\r\n\r\n{}',
		);
		expect(received).toEqual(['{}']);
	});

	it('calls the close handler once when the stream ends', () => {
		const { incoming, transport } = setup();
		let closes = 0;
		transport.onClose(() => (closes += 1));
		incoming.end();
		incoming.destroy();
		return new Promise<void>((resolve) =>
			setImmediate(() => {
				expect(closes).toBe(1);
				resolve();
			}),
		);
	});

	it('ends the output stream when closed', () => {
		const { outgoing, transport } = setup();
		transport.close();
		expect(outgoing.writableEnded).toBe(true);
	});

	it('closes on a declared length above the cap', () => {
		const { incoming, outgoing, transport } = setup();
		let closes = 0;
		transport.onClose(() => (closes += 1));
		incoming.write('Content-Length: 67108865\r\n\r\n');
		expect(closes).toBe(1);
		expect(outgoing.writableEnded).toBe(true);
	});

	it('ignores data that arrives after close', () => {
		const { incoming, received, transport } = setup();
		transport.close();
		incoming.write(frame('{"a":1}'));
		expect(received).toEqual([]);
	});

	it('removes its stream listeners when closed', () => {
		const { incoming, transport } = setup();
		transport.close();
		expect(incoming.listenerCount('data')).toBe(0);
		expect(incoming.listenerCount('end')).toBe(0);
		expect(incoming.listenerCount('close')).toBe(0);
	});

	it('pauses the input until a message handler is set', async () => {
		const incoming = new PassThrough();
		const transport = createStdioTransport(incoming, new PassThrough());
		incoming.write(Buffer.concat([frame('{"a":1}'), frame('{"b":2}')]));
		await new Promise((resolve) => setImmediate(resolve));
		expect(incoming.isPaused()).toBe(true);
		const received: string[] = [];
		transport.onMessage((message) => received.push(message));
		await new Promise((resolve) => setImmediate(resolve));
		expect(received).toEqual(['{"a":1}', '{"b":2}']);
	});

	it('discards unread messages on close() after the input ended, and reports closed once', async () => {
		const incoming = new PassThrough();
		const transport = createStdioTransport(incoming, new PassThrough());
		incoming.write(frame('{"a":1}'));
		incoming.end();
		await new Promise((resolve) => setImmediate(resolve));
		let closes = 0;
		transport.onClose(() => (closes += 1));
		transport.close();
		const received: string[] = [];
		transport.onMessage((message) => received.push(message));
		await new Promise((resolve) => setImmediate(resolve));
		expect(received).toEqual([]);
		expect(closes).toBe(1);
	});

	it.each([
		'Content-Length: ',
		'Content-Length: 0x2',
		'Content-Length: 2e0',
		'Content-Length:  2',
	])('closes on the length value %j', (header) => {
		const { incoming, received, transport } = setup();
		let closes = 0;
		transport.onClose(() => (closes += 1));
		incoming.write(Buffer.concat([Buffer.from(`${header}\r\n\r\n`), Buffer.from('{}')]));
		expect(closes).toBe(1);
		expect(received).toEqual([]);
	});

	it.each([0, 1, 2, 3])(
		'accepts an 8192-byte header whose separator is split after %i bytes',
		(splitAt) => {
			const { incoming, received } = setup();
			const line = 'Content-Length: 2\r\n';
			const header = `${line}X-Pad: ${'x'.repeat(8192 - line.length - 7)}`;
			expect(header.length).toBe(8192);
			const bytes = Buffer.from(`${header}\r\n\r\n{}`);
			const cut = 8192 + splitAt;
			incoming.write(bytes.subarray(0, cut));
			incoming.write(bytes.subarray(cut));
			expect(received).toEqual(['{}']);
		},
	);

	it('reports closed when the close handler is set after close', () => {
		const { transport } = setup();
		transport.close();
		let closes = 0;
		transport.onClose(() => (closes += 1));
		expect(closes).toBe(1);
	});

	it('delivers a message whose header is split across chunks', () => {
		const { incoming, received } = setup();
		incoming.write('Content-Le');
		incoming.write('ngth: 2\r\n\r');
		incoming.write('\n{}');
		expect(received).toEqual(['{}']);
	});

	it('delivers a large body that arrives in many small chunks', () => {
		const { incoming, received } = setup();
		const body = JSON.stringify({ text: 'x'.repeat(10_000) });
		const bytes = frame(body);
		for (let at = 0; at < bytes.length; at += 100) incoming.write(bytes.subarray(at, at + 100));
		expect(received).toEqual([body]);
	});

	it('does not throw on an input error after close', () => {
		const { incoming, transport } = setup();
		transport.close();
		expect(() => incoming.emit('error', new Error('late'))).not.toThrow();
	});

	it('closes when the header block has no terminator within 8 KiB', () => {
		const { incoming, transport } = setup();
		let closes = 0;
		transport.onClose(() => (closes += 1));
		incoming.write('X'.repeat(9000));
		expect(closes).toBe(1);
	});

	it('closes when the output stalls past 64 MiB of queued bytes', () => {
		const stalled = new Writable({ write: () => undefined });
		const transport = createStdioTransport(new PassThrough(), stalled);
		let closes = 0;
		transport.onClose(() => (closes += 1));
		transport.send('a'.repeat(40 * 1024 * 1024));
		expect(closes).toBe(0);
		transport.send('a'.repeat(40 * 1024 * 1024));
		expect(closes).toBe(1);
		expect(stalled.destroyed).toBe(true);
	});

	it('delivers messages received before the handler was set, then reports closed', async () => {
		const incoming = new PassThrough();
		const transport = createStdioTransport(incoming, new PassThrough());
		incoming.write(frame('{"a":1}'));
		incoming.end();
		await new Promise((resolve) => setImmediate(resolve));
		const events: string[] = [];
		transport.onClose(() => events.push('closed'));
		transport.onMessage((message) => events.push(message));
		await new Promise((resolve) => setImmediate(resolve));
		expect(events).toEqual(['{"a":1}', 'closed']);
	});

	it.each(['Content-Length: abc', 'X-Other: 1', 'Content-Length: -1'])(
		'closes on the bad header %s and does not skip to the next frame',
		(header) => {
			const { incoming, received, transport } = setup();
			let closes = 0;
			transport.onClose(() => (closes += 1));
			incoming.write(Buffer.concat([Buffer.from(`${header}\r\n\r\n`), frame('{"a":1}')]));
			expect(closes).toBe(1);
			expect(received).toEqual([]);
		},
	);

	it('treats an output error as a close', () => {
		const { outgoing, transport } = setup();
		let closes = 0;
		transport.onClose(() => (closes += 1));
		outgoing.emit('error', new Error('EPIPE'));
		expect(closes).toBe(1);
	});

	it('treats the output closing as a close', () => {
		const { outgoing, transport } = setup();
		let closes = 0;
		transport.onClose(() => (closes += 1));
		outgoing.destroy();
		return new Promise<void>((resolve) =>
			setImmediate(() => {
				expect(closes).toBe(1);
				resolve();
			}),
		);
	});
});
