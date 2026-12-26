import type { Readable, Writable } from 'node:stream';
import type { Transport } from './transport';

const headerSeparator = '\r\n\r\n';
const lengthHeaderName = 'content-length';
const maxContentLength = 64 * 1024 * 1024;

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
	let pending: Buffer = Buffer.alloc(0);
	const unhandled: string[] = [];
	let closed = false;
	let closeReported = false;

	const reportClose = () => {
		if (closeReported || !closeHandler) return;
		closeReported = true;
		closeHandler();
	};

	const onData = (chunk: Buffer | string) => {
		if (closed) return;
		pending = Buffer.concat([pending, typeof chunk === 'string' ? Buffer.from(chunk) : chunk]);
		drain();
	};
	const signalClose = () => {
		if (closed) return;
		closed = true;
		pending = Buffer.alloc(0);
		unhandled.length = 0;
		input.off('data', onData);
		input.off('end', signalClose);
		input.off('close', signalClose);
		input.off('error', signalClose);
		reportClose();
	};

	const deliver = (message: string) => {
		if (messageHandler) messageHandler(message);
		else unhandled.push(message);
	};

	function drain() {
		while (!closed) {
			const headerEnd = pending.indexOf(headerSeparator);
			if (headerEnd < 0) return;
			const bodyStart = headerEnd + headerSeparator.length;
			const length = readContentLength(pending.subarray(0, headerEnd).toString('utf8'));
			if (length === undefined) {
				// Without a length the body cannot be skipped, so drop the bad header and resync.
				pending = pending.subarray(bodyStart);
				continue;
			}
			if (length > maxContentLength) {
				// A declared size this large is a protocol error. Stop reading.
				output.end();
				signalClose();
				return;
			}
			if (pending.length < bodyStart + length) return;
			const body = pending.subarray(bodyStart, bodyStart + length).toString('utf8');
			pending = pending.subarray(bodyStart + length);
			deliver(body);
		}
	}

	input.on('data', onData);
	input.on('end', signalClose);
	input.on('close', signalClose);
	input.on('error', signalClose);
	output.on('error', () => undefined);

	return {
		send(message) {
			if (closed) return;
			output.write(
				`Content-Length: ${Buffer.byteLength(message)}${headerSeparator}${message}`,
			);
		},
		onMessage(handler) {
			messageHandler = handler;
			for (const message of unhandled.splice(0)) handler(message);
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
