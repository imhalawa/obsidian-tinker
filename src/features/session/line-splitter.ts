import { MAX_MESSAGE_LENGTH } from './message-types';

export type SplitEvent =
	{ readonly kind: 'line'; readonly line: string } | { readonly kind: 'too-long' };

export interface LineSplitter {
	/** Takes the next chunk and returns the lines it completed. */
	push(chunk: string): SplitEvent[];
	/** Takes the end of the stream. Returns the last line if it had no newline. */
	end(): SplitEvent[];
	/** Characters held for a line that has no newline yet. At most the limit plus one. */
	pendingLength(): number;
}

/**
 * Turns chunks into lines. Keeps a partial last line, drops a trailing `\r`,
 * and drops a line over the limit, saying so once. Memory stays near the limit.
 */
export function createLineSplitter(maxLength: number = MAX_MESSAGE_LENGTH): LineSplitter {
	let pending = '';
	let dropping = false;

	function finish(line: string, events: SplitEvent[]): void {
		const text = line.endsWith('\r') ? line.slice(0, -1) : line;
		if (dropping || text.length > maxLength) events.push({ kind: 'too-long' });
		else events.push({ kind: 'line', line: text });
		dropping = false;
	}

	return {
		push(chunk) {
			const events: SplitEvent[] = [];
			let start = 0;
			let newline = chunk.indexOf('\n', start);
			while (newline !== -1) {
				// Check the length first so a huge dropped line is never joined into one string.
				if (dropping || pending.length + (newline - start) > maxLength + 1) {
					dropping = true;
					finish('', events);
				} else finish(pending + chunk.slice(start, newline), events);
				pending = '';
				start = newline + 1;
				newline = chunk.indexOf('\n', start);
			}
			if (!dropping) {
				// One extra character leaves room for a `\r` that is not part of the line.
				const room = maxLength + 1 - pending.length;
				if (chunk.length - start > room) {
					dropping = true;
					pending = '';
				} else pending += chunk.slice(start);
			}
			return events;
		},
		end() {
			const events: SplitEvent[] = [];
			if (pending !== '' || dropping) finish(pending, events);
			pending = '';
			return events;
		},
		pendingLength: () => pending.length,
	};
}
