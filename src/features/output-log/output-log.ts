import { normalizeNewlines, withoutTrailingCarriageReturn } from '../../text';

export type LogStream = 'stdout' | 'stderr' | 'input';

export interface LogLine {
	stream: LogStream;
	text: string;
}

type ProgramStream = Exclude<LogStream, 'input'>;

function lastBytesOf(text: string, maxBytes: number): string {
	let tail = text.slice(-maxBytes);
	while (tail !== '' && Buffer.byteLength(tail) > maxBytes) tail = tail.slice(1);
	return tail;
}

/**
 * Keeps what a program printed as whole lines, newest last, up to a limit.
 * Pieces of a line that arrive in separate chunks are joined per stream, so
 * many threads printing at once never produce a torn line from one stream.
 */
export class OutputLog {
	droppedLines = 0;
	private readonly completed: LogLine[] = [];
	private start = 0;
	private readonly pending: Record<ProgramStream, string> = { stdout: '', stderr: '' };
	private readonly maxLines: number;
	private readonly maxLineLength: number;

	/** `maxLineLength` caps one line, so a program that never prints a newline cannot fill memory. */
	constructor(maxLines: number, maxLineLength = 20_000) {
		this.maxLines = maxLines;
		this.maxLineLength = maxLineLength;
	}

	write(stream: ProgramStream, chunk: string): void {
		const normalized = normalizeNewlines(chunk);
		let waiting = this.pending[stream];
		if (waiting.endsWith('\r') && normalized.startsWith('\n')) waiting = waiting.slice(0, -1);
		const pieces = normalized.split('\n');
		const last = pieces.pop() ?? '';
		if (pieces.length === 0) {
			this.pending[stream] = this.clip(waiting + last);
			return;
		}
		pieces[0] = waiting + (pieces[0] ?? '');
		for (const piece of pieces) this.append({ stream, text: this.clip(piece) });
		this.pending[stream] = this.clip(last);
	}

	writeInput(text: string): void {
		this.flushPending();
		this.append({ stream: 'input', text });
	}

	lines(): LogLine[] {
		const partial: LogLine[] = [];
		for (const stream of ['stdout', 'stderr'] as const) {
			const text = withoutTrailingCarriageReturn(this.pending[stream]);
			if (text !== '') partial.push({ stream, text });
		}
		return [...this.completed.slice(this.start), ...partial];
	}

	endsWithPartialLine(): boolean {
		return this.pending.stdout !== '' || this.pending.stderr !== '';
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
		return text.length > this.maxLineLength ? `${text.slice(0, this.maxLineLength)}…` : text;
	}

	private flushPending(): void {
		for (const stream of ['stdout', 'stderr'] as const) {
			if (this.pending[stream] === '') continue;
			this.append({ stream, text: withoutTrailingCarriageReturn(this.pending[stream]) });
			this.pending[stream] = '';
		}
	}

	private append(line: LogLine): void {
		this.completed.push(line);
		if (this.completed.length - this.start > this.maxLines) {
			this.start++;
			this.droppedLines++;
			if (this.start > this.maxLines) {
				this.completed.splice(0, this.start);
				this.start = 0;
			}
		}
	}
}
