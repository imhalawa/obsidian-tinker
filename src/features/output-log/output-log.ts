import { normalizeNewlines } from '../../text';

export type LogStream = 'stdout' | 'stderr' | 'input';

export interface LogLine {
	stream: LogStream;
	text: string;
}

type ProgramStream = Exclude<LogStream, 'input'>;

interface PendingLine {
	text: string;
	/** The line already reached the length limit, so the rest of it is ignored. */
	cut: boolean;
	/** The chunk ended in `\r`. It is kept out of the text until the next chunk shows what it was. */
	returnWaiting: boolean;
}

const ellipsis = '…';

/** A huge chunk is split in steps of this many lines, so old lines are dropped as it goes. */
const evictEvery = 2_000;

function isLowSurrogate(text: string, index: number): boolean {
	const code = text.charCodeAt(index);
	return code >= 0xdc00 && code <= 0xdfff;
}

/** The first `length` characters, shortened by one when that would split a surrogate pair. */
function firstCharactersOf(text: string, length: number): string {
	const end = length > 0 && isLowSurrogate(text, length) ? length - 1 : length;
	return text.slice(0, end);
}

function lastBytesOf(text: string, maxBytes: number): string {
	let tail = text.slice(-maxBytes);
	while (tail !== '' && Buffer.byteLength(tail) > maxBytes) tail = tail.slice(1);
	return tail !== '' && isLowSurrogate(tail, 0) ? tail.slice(1) : tail;
}

const emptyPending = (): PendingLine => ({ text: '', cut: false, returnWaiting: false });

/**
 * Keeps what a program printed as whole lines, newest last, up to a limit.
 * Pieces of a line that arrive in separate chunks are joined per stream, so
 * many threads printing at once never produce a torn line from one stream.
 */
export class OutputLog {
	droppedLines = 0;
	private readonly completed: LogLine[] = [];
	private start = 0;
	private readonly pending: Record<ProgramStream, PendingLine> = {
		stdout: emptyPending(),
		stderr: emptyPending(),
	};
	private readonly maxLines: number;
	private readonly maxLineLength: number;

	/** `maxLineLength` caps one line, so a program that never prints a newline cannot fill memory. */
	constructor(maxLines: number, maxLineLength = 20_000) {
		this.maxLines = maxLines;
		this.maxLineLength = maxLineLength;
	}

	write(stream: ProgramStream, chunk: string): void {
		const waiting = this.pending[stream];
		let normalized = normalizeNewlines(chunk);
		if (normalized === '') return;
		if (waiting.returnWaiting) {
			waiting.returnWaiting = false;
			if (!normalized.startsWith('\n')) this.join(waiting, '\r');
		}
		const endsWithReturn = normalized.endsWith('\r');
		if (endsWithReturn) normalized = normalized.slice(0, -1);
		const pieces = normalized.split('\n');
		const last = pieces.pop() ?? '';
		if (pieces.length === 0) {
			this.join(waiting, last);
		} else {
			this.join(waiting, pieces[0] ?? '');
			this.append({ stream, text: waiting.text });
			this.pending[stream] = emptyPending();
			this.join(this.pending[stream], last);
			for (let index = 1; index < pieces.length; index++) {
				this.append({ stream, text: this.clip(pieces[index] ?? '') });
				if (index % evictEvery === 0) this.evict();
			}
		}
		this.pending[stream].returnWaiting = endsWithReturn;
		this.evict();
	}

	/** Returns the text as the log keeps it, which may be clipped. */
	writeInput(text: string): string {
		this.flushPending();
		const kept = this.clip(text);
		this.append({ stream: 'input', text: kept });
		this.evict();
		return kept;
	}

	lines(): LogLine[] {
		const partial: LogLine[] = [];
		for (const stream of ['stdout', 'stderr'] as const) {
			const text = this.pending[stream].text;
			if (text !== '') partial.push({ stream, text });
		}
		return [...this.completed.slice(this.start), ...partial];
	}

	endsWithPartialLine(): boolean {
		return [this.pending.stdout, this.pending.stderr].some(
			(line) => line.text !== '' || line.returnWaiting,
		);
	}

	/** The last whole lines that fit in `maxBytes`, joined by newlines. */
	tailText(maxBytes: number): string {
		const lines = this.lines();
		const kept: string[] = [];
		let bytes = 0;
		for (let index = lines.length - 1; index >= 0; index--) {
			const text = lines[index]?.text ?? '';
			const size = Buffer.byteLength(text) + (kept.length > 0 ? 1 : 0);
			if (bytes + size > maxBytes) {
				if (kept.length === 0) kept.push(lastBytesOf(text, maxBytes));
				break;
			}
			bytes += size;
			kept.unshift(text);
		}
		return kept.join('\n');
	}

	private clip(text: string): string {
		return text.length > this.maxLineLength
			? `${firstCharactersOf(text, this.maxLineLength)}${ellipsis}`
			: text;
	}

	/** Adds text to an unfinished line. Past the length limit the rest of the line is ignored. */
	private join(line: PendingLine, text: string): void {
		if (line.cut || text === '') return;
		const room = this.maxLineLength - line.text.length;
		if (text.length <= room) {
			line.text += text;
			return;
		}
		line.text += `${firstCharactersOf(text, room)}${ellipsis}`;
		line.cut = true;
	}

	private flushPending(): void {
		for (const stream of ['stdout', 'stderr'] as const) {
			const text = this.pending[stream].text;
			this.pending[stream] = emptyPending();
			if (text !== '') this.append({ stream, text });
		}
	}

	private countPending(): number {
		return (
			(this.pending.stdout.text === '' ? 0 : 1) + (this.pending.stderr.text === '' ? 0 : 1)
		);
	}

	/**
	 * Pending lines are shown too, so they count against the limit like finished ones.
	 * When finished lines are gone and pending ones still exceed it, a pending line is dropped.
	 */
	private evict(): void {
		const pendingCount = this.countPending();
		const room = Math.max(0, this.maxLines - pendingCount);
		const excess = this.completed.length - this.start - room;
		if (excess > 0) {
			this.start += excess;
			this.droppedLines += excess;
		}
		let stillPending = pendingCount;
		for (const stream of ['stdout', 'stderr'] as const) {
			if (stillPending <= this.maxLines) break;
			if (this.pending[stream].text === '') continue;
			this.pending[stream] = emptyPending();
			this.droppedLines++;
			stillPending--;
		}
		if (this.start > this.maxLines) {
			this.completed.splice(0, this.start);
			this.start = 0;
		}
	}

	private append(line: LogLine): void {
		this.completed.push(line);
	}
}
