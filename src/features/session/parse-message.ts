import { MAX_MESSAGE_LENGTH } from './message-types';
import type { Bundle, FromDriverMessage, ParseResult, RejectReason } from './message-types';

type Fields = Readonly<Record<string, unknown>>;
type Built = FromDriverMessage | RejectReason;

function isRecord(value: unknown): value is Fields {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isCount(value: unknown): value is number {
	return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function readBundle(value: unknown): Bundle | RejectReason {
	if (!isRecord(value)) return 'bad-shape';
	const bundle: Record<string, string> = {};
	for (const [key, data] of Object.entries(value)) {
		if (key === '__proto__') return 'bad-shape';
		if (typeof data !== 'string') return 'bad-text';
		bundle[key] = data;
	}
	return bundle;
}

function build(type: string, fields: Fields): Built {
	switch (type) {
		case 'ready':
		case 'need-input':
		case 'clear':
			return { type };
		case 'out': {
			if (typeof fields['text'] !== 'string') return 'bad-text';
			const stream = fields['stream'];
			if (stream !== 'stdout' && stream !== 'stderr') return 'bad-shape';
			return { type, stream, text: fields['text'] };
		}
		case 'value':
		case 'show': {
			const bundle = readBundle(fields['bundle']);
			return typeof bundle === 'string' ? bundle : { type, bundle };
		}
		case 'error': {
			const { kind, text, line } = fields;
			if (typeof kind !== 'string' || typeof text !== 'string') return 'bad-text';
			if (line === undefined) return { type, kind, text };
			return isCount(line) ? { type, kind, line, text } : 'bad-shape';
		}
		case 'done': {
			const { id, ok, n, ms } = fields;
			if (typeof ok !== 'boolean') return 'bad-shape';
			if (id !== undefined && typeof id !== 'string') return 'bad-text';
			if ((n !== undefined && !isCount(n)) || (ms !== undefined && !isCount(ms)))
				return 'bad-shape';
			return {
				type,
				ok,
				...(id === undefined ? {} : { id }),
				...(n === undefined ? {} : { n }),
				...(ms === undefined ? {} : { ms }),
			};
		}
		default:
			return 'unknown-type';
	}
}

/**
 * Reads one line from a driver. Never throws: a bad line comes back as a reason.
 * Fields it does not know are dropped.
 */
export function parseMessage(line: string, maxLength: number = MAX_MESSAGE_LENGTH): ParseResult {
	if (line.length > maxLength) return { ok: false, reason: 'too-long' };
	let data: unknown;
	try {
		data = JSON.parse(line);
	} catch {
		return { ok: false, reason: 'not-json' };
	}
	if (!isRecord(data) || typeof data['type'] !== 'string')
		return { ok: false, reason: 'bad-shape' };
	const built = build(data['type'], data);
	return typeof built === 'string' ? { ok: false, reason: built } : { ok: true, message: built };
}
