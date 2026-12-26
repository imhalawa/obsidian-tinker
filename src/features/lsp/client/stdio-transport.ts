import type { Readable, Writable } from 'node:stream';
import type { Transport } from './transport';

const headerSeparator = '\r\n\r\n';
const lengthHeaderName = 'content-length';
const maxContentLength = 64 * 1024 * 1024;
const maxHeaderBytes = 8 * 1024;
// Up to three separator bytes can already be buffered when the header is at its limit.
const maxPendingSeparatorBytes = headerSeparator.length - 1;
const maxQueuedOutputBytes = 64 * 1024 * 1024;

/** Returns the body length from a header block, or undefined when it has none. */
function readContentLength(headerBlock: string): number | undefined {
	for (const line of headerBlock.split('\r\n')) {
		const colon = line.indexOf(':');
		if (colon < 0) continue;
		if (line.slice(0, colon).trim().toLowerCase() !== lengthHeaderName) continue;
		// One optional space after the colon, then decimal digits only.
		const raw = line.slice(colon + 1);
		const value = raw.startsWith(' ') ? raw.slice(1) : raw;
		if (value === '' || [...value].some((char) => char < '0' || char > '9')) return undefined;
		const length = Number(value);
		return Number.isSafeInteger(length) ? length : undefined;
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
	let closed = false;
	let closeReported = false;

	const reportClose = () => {
		if (closeReported || !closeHandler) return;
		closeReported = true;
		closeHandler();
	};

	const onData = (chunk: Buffer | string) => {
		if (closed) return;
		consume(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
	};
	const onOutputClose = () => signalClose();
	const ignoreError = () => undefined;
	const signalClose = () => {
		if (closed) return;
		closed = true;
		header = Buffer.alloc(0);
		bodyLength = undefined;
		bodyChunks = [];
		bodyBytes = 0;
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
	const fail = (stalledOutput = false) => {
		if (stalledOutput) output.destroy();
		else output.end();
		signalClose();
	};

	/** Reads the header block from the front of data. Returns the rest of data, or undefined on error. */
	function readHeader(data: Buffer): Buffer | undefined {
		const joined = header.length === 0 ? data : Buffer.concat([header, data]);
		const headerEnd = joined.indexOf(headerSeparator);
		if (headerEnd < 0) {
			if (joined.length > maxHeaderBytes + maxPendingSeparatorBytes) return undefined;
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
			messageHandler?.(body);
		}
	}

	input.on('data', onData);
	input.on('end', onInputGone);
	input.on('close', onInputGone);
	input.on('error', onInputGone);
	// Late errors after close must not become uncaught exceptions.
	input.on('error', ignoreError);
	// Nothing is read until a message handler is set, so nothing queues without a bound.
	input.pause();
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
			if (queuedOutputBytes > maxQueuedOutputBytes) fail(true);
		},
		onMessage(handler) {
			messageHandler = handler;
			if (closed) reportClose();
			else input.resume();
		},
		onClose(handler) {
			closeHandler = handler;
			if (closed) reportClose();
		},
		close() {
			output.end();
			signalClose();
		},
	};
}
