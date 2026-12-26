import type { ToDriverMessage } from './message-types';

/** Writes one message (the size limit applies to driver messages only; the session process checks block size) as one line ending in a newline. JSON escapes every raw newline inside. */
export function encodeMessage(message: ToDriverMessage): string {
	const json = JSON.stringify(message)
		.replaceAll('\u2028', '\\u2028')
		.replaceAll('\u2029', '\\u2029');
	return `${json}\n`;
}
