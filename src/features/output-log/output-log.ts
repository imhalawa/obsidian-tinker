import { normalizeNewlines } from '../../text';
export type LogStream = 'stdout' | 'stderr' | 'input';

export interface LogLine {
	stream: LogStream;
	text: string;
}

type ProgramStream = Exclude<LogStream, 'input'>;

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

	constructor(maxLines: number) {
		this.maxLines = maxLines;
	}

	write(stream: ProgramStream, chunk: string): void {
		const pieces = normalizeNewlines(this.pending[stream] + chunk).split('\n');
		this.pending[stream] = pieces.pop() ?? '';
		for (const piece of pieces) this.append({ stream, text: piece });
	}

	writeInput(text: string): void {
		this.flushPending();
		this.append({ stream: 'input', text });
	}

	lines(): LogLine[] {
		const partial: LogLine[] = [];
		for (const stream of ['stdout', 'stderr'] as const) {
			if (this.pending[stream] !== '') partial.push({ stream, text: this.pending[stream] });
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
			if (bytes + size > maxBytes) break;
			bytes += size;
			kept.unshift(text);
		}
		return kept.join('\n');
	}

	private flushPending(): void {
		for (const stream of ['stdout', 'stderr'] as const) {
			if (this.pending[stream] === '') continue;
			this.append({ stream, text: this.pending[stream] });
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
