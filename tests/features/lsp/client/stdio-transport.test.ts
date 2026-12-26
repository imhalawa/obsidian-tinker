import { PassThrough } from 'node:stream';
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

	it('holds messages until a message handler is set', () => {
		const incoming = new PassThrough();
		const transport = createStdioTransport(incoming, new PassThrough());
		incoming.write(Buffer.concat([frame('{"a":1}'), frame('{"b":2}')]));
		const received: string[] = [];
		transport.onMessage((message) => received.push(message));
		expect(received).toEqual(['{"a":1}', '{"b":2}']);
	});

	it('reports closed when the close handler is set after close', () => {
		const { transport } = setup();
		transport.close();
		let closes = 0;
		transport.onClose(() => (closes += 1));
		expect(closes).toBe(1);
	});
});
