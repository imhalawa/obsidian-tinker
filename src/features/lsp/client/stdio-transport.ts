import type { Readable, Writable } from 'node:stream';
import type { Transport } from './transport';

const headerSeparator = '\r\n\r\n';
const lengthHeaderName = 'content-length';
const maxContentLength = 64 * 1024 * 1024;
const maxHeaderBytes = 8 * 1024;
const maxQueuedOutputBytes = 64 * 1024 * 1024;

/** Returns the body length from a header block, or undefined when it has none. */
function readContentLength(headerBlock: string): number | undefined {
	for (const line of headerBlock.split('\r\n')) {
		const colon = line.indexOf(':');
		if (colon < 0) continue;
		if (line.slice(0, colon).trim().toLowerCase() !== lengthHeaderName) continue;
		const length = Number(line.slice(colon + 1).trim());
		return Number.isInteger(length) && length >= 0 ? length : undefined;
	}
	return undefined;
}

export function createStdioTransport(input: Readable, output: Writable): Transport {
	let messageHandler: ((message: string) => void) | undefined;
	let closeHandler: (() => void) | undefined;
	// Header phase keeps the bytes seen so far. Body phase keeps chunks until the body is whole.
	let header: Buffer = Buffer.alloc(0);
	let bodyLength: number | undefined;
	let bodyChunks: Buffer[] = [];
	let bodyBytes = 0;
	let queuedOutputBytes = 0;
	const unhandled: string[] = [];
	let closed = false;
	let closeReported = false;

	const reportClose = () => {
		if (closeReported || !closeHandler) return;
		// Messages that arrived before the handler was set go out first.
		if (!messageHandler && unhandled.length > 0) return;
		closeReported = true;
		closeHandler();
	};

	const onData = (chunk: Buffer | string) => {
		if (closed) return;
		consume(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
	};
	const onOutputClose = () => signalClose();
	const ignoreError = () => undefined;
	const signalClose = (discardUnhandled = false) => {
		if (closed) return;
		closed = true;
		header = Buffer.alloc(0);
		bodyLength = undefined;
		bodyChunks = [];
		bodyBytes = 0;
		if (discardUnhandled === true) unhandled.length = 0;
		input.off('data', onData);
		input.off('end', onInputGone);
		input.off('close', onInputGone);
		input.off('error', onInputGone);
		output.off('error', onOutputClose);
		output.off('close', onOutputClose);
		reportClose();
	};
	const onInputGone = () => signalClose();

	/** A protocol error or a dead stream. Stop reading and let the other side go. */
	const fail = () => {
		output.end();
		signalClose();
	};

	const deliver = (message: string) => {
		if (messageHandler) messageHandler(message);
		else unhandled.push(message);
	};

	/** Reads the header block from the front of data. Returns the rest of data, or undefined on error. */
	function readHeader(data: Buffer): Buffer | undefined {
		const joined = header.length === 0 ? data : Buffer.concat([header, data]);
		const headerEnd = joined.indexOf(headerSeparator);
		if (headerEnd < 0) {
			if (joined.length > maxHeaderBytes) return undefined;
			header = joined === data ? Buffer.from(data) : joined;
			return Buffer.alloc(0);
		}
		if (headerEnd > maxHeaderBytes) return undefined;
		const length = readContentLength(joined.subarray(0, headerEnd).toString('utf8'));
		if (length === undefined || length > maxContentLength) return undefined;
		header = Buffer.alloc(0);
		bodyLength = length;
		bodyChunks = [];
		bodyBytes = 0;
		return joined.subarray(headerEnd + headerSeparator.length);
	}

	function consume(chunk: Buffer) {
		let data = chunk;
		while (!closed) {
			if (bodyLength === undefined) {
				if (data.length === 0) return;
				const rest = readHeader(data);
				if (!rest) {
					fail();
					return;
				}
				data = rest;
				continue;
			}
			const missing = bodyLength - bodyBytes;
			if (data.length < missing) {
				bodyChunks.push(data);
				bodyBytes += data.length;
				return;
			}
			bodyChunks.push(data.subarray(0, missing));
			const body = Buffer.concat(bodyChunks).toString('utf8');
			bodyLength = undefined;
			bodyChunks = [];
			bodyBytes = 0;
			data = data.subarray(missing);
			deliver(body);
		}
	}

	input.on('data', onData);
	input.on('end', onInputGone);
	input.on('close', onInputGone);
	input.on('error', onInputGone);
	// Late errors after close must not become uncaught exceptions.
	input.on('error', ignoreError);
	output.on('error', onOutputClose);
	output.on('close', onOutputClose);
	output.on('error', ignoreError);

	return {
		send(message) {
			if (closed) return;
			const frame = `Content-Length: ${Buffer.byteLength(message)}${headerSeparator}${message}`;
			const size = Buffer.byteLength(frame);
			queuedOutputBytes += size;
			output.write(frame, () => {
				queuedOutputBytes -= size;
			});
			if (queuedOutputBytes > maxQueuedOutputBytes) fail();
		},
		onMessage(handler) {
			messageHandler = handler;
			for (const message of unhandled.splice(0)) handler(message);
			if (closed) reportClose();
		},
		onClose(handler) {
			closeHandler = handler;
			if (closed) reportClose();
		},
		close() {
			output.end();
			signalClose(true);
		},
	};
}
