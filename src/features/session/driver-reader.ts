import { createLineSplitter } from './line-splitter';
import type { FromDriverMessage, RejectReason } from './message-types';
import { parseMessage } from './parse-message';

export interface DriverReaderHandlers {
	onMessage(message: FromDriverMessage): void;
	/** A line that was dropped. The reader goes on with the next one. */
	onBadLine(reason: RejectReason): void;
}

export interface DriverReader {
	push(chunk: string): void;
	/** The stream ended: reads the last line if it had no line break. */
	end(): void;
}

/** Turns what a driver writes into checked messages. Never throws. */
export function createDriverReader(handlers: DriverReaderHandlers): DriverReader {
	const splitter = createLineSplitter();
	const handle = (events: ReturnType<typeof splitter.push>) => {
		for (const event of events) {
			if (event.kind === 'too-long') {
				handlers.onBadLine('too-long');
				continue;
			}
			if (event.line === '') continue;
			const result = parseMessage(event.line);
			if (result.ok) handlers.onMessage(result.message);
			else handlers.onBadLine(result.reason);
		}
	};
	return {
		push: (chunk) => handle(splitter.push(chunk)),
		end: () => handle(splitter.end()),
	};
}
