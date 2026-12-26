import {
	endStyle,
	normalizeNewlines,
	splitUnfinishedEscape,
	styleCodes,
	type AnsiStyle,
} from '../../text';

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
	/** From the log's one counter, given when the line gets its first text. 0 means not numbered yet. */
	order: number;
	/** The line was dropped before its newline came. The rest of it is ignored. */
	dropped: boolean;
	/** The colors in force where the line began. They are saved with its text. */
	start: AnsiStyle;
	/** How many characters at the start of `text` are color codes. They do not count toward the limit. */
	lead: number;
}

const ellipsis = '…';
const escapeCharacter = String.fromCharCode(27);
const resetCode = `${escapeCharacter}[0m`;
/** A color or cursor code is short. A longer unfinished one is noise and is left in the text. */
const longestUnfinishedEscape = 64;
/** The most characters of color codes a saved line keeps in front of its text. */
const longestLead = 64;

/** A huge chunk is split in steps of this many lines, so old lines are dropped as it goes. */
const evictEvery = 2_000;

/** How many characters at the start of the text are color codes such as `ESC[31m`. */
function leadingCodes(text: string): number {
	let end = 0;
	while (text[end] === escapeCharacter && text[end + 1] === '[') {
		let index = end + 2;
		while (
			index < text.length &&
			((text[index] ?? '') === ';' || (text[index] ?? '') === ':' || isDigit(text, index))
		)
			index++;
		if (text[index] !== 'm') break;
		end = index + 1;
	}
	return end;
}

function isDigit(text: string, index: number): boolean {
	const code = text.charCodeAt(index);
	return code >= 48 && code <= 57;
}

function isLowSurrogate(text: string, index: number): boolean {
	const code = text.charCodeAt(index);
	return code >= 0xdc00 && code <= 0xdfff;
}

/** Where an escape code that the text ends inside begins, or -1 when the text ends outside one. */
function unfinishedEscapeStart(text: string): number {
	const start = text.lastIndexOf(escapeCharacter);
	if (start < 0) return -1;
	if (start === text.length - 1) return start;
	if (text[start + 1] !== '[') return -1;
	for (let index = start + 2; index < text.length; index++) {
		const code = text.charCodeAt(index);
		// A code ends at its final character. Anything before it is a parameter.
		if (code >= 0x40 && code <= 0x7e) return -1;
		if (code < 0x20 || code > 0x3f) return -1;
	}
	return start;
}

/**
 * The first `length` characters, shortened by one when that would split a surrogate pair, and
 * never ending inside a color code.
 */
function firstCharactersOf(text: string, length: number): string {
	const end = length > 0 && isLowSurrogate(text, length) ? length - 1 : length;
	const cut = text.slice(0, end);
	const half = end < text.length ? unfinishedEscapeStart(cut) : -1;
	return half < 0 ? cut : cut.slice(0, half);
}

function lastBytesOf(text: string, maxBytes: number): string {
	let tail = text.slice(-maxBytes);
	while (tail !== '' && Buffer.byteLength(tail) > maxBytes) tail = tail.slice(1);
	return tail !== '' && isLowSurrogate(tail, 0) ? tail.slice(1) : tail;
}

interface CompletedLine {
	line: LogLine;
	/** From the same counter as pending lines, so ages compare across both. */
	order: number;
	/** Set when the line is evicted. The entry stays in the array until it is compacted. */
	evicted: boolean;
	/** Finished after a newer line, so it is out of order in the array. */
	late: boolean;
}

const emptyPending = (): PendingLine => ({
	text: '',
	cut: false,
	returnWaiting: false,
	order: 0,
	dropped: false,
	start: {},
	lead: 0,
});

/**
 * Keeps what a program printed as whole lines, newest last, up to a limit.
 * Pieces of a line that arrive in separate chunks are joined per stream, so
 * many threads printing at once never produce a torn line from one stream.
 */
export class OutputLog {
	droppedLines = 0;
	private readonly completed: CompletedLine[] = [];
	/** First entry not evicted. */
	private start = 0;
	/** First entry not evicted and not late. Entries from here on are in age order. */
	private head = 0;
	/** Late lines not yet evicted. There are few, so eviction checks them one by one. */
	private lateLines: CompletedLine[] = [];
	private live = 0;
	private newestOrder = 0;
	private lineCount = 0;
	private readonly pending: Record<ProgramStream, PendingLine> = {
		stdout: emptyPending(),
		stderr: emptyPending(),
	};
	/** The colors at the end of everything each stream wrote so far, clipped or not. */
	private readonly running: Record<ProgramStream, AnsiStyle> = { stdout: {}, stderr: {} };
	/** The start of a color code that a chunk ended in the middle of. The next chunk finishes it. */
	private readonly unfinishedEscape: Record<ProgramStream, string> = { stdout: '', stderr: '' };
	private readonly maxLines: number;
	private readonly maxLineLength: number;

	/** `maxLineLength` caps one line, so a program that never prints a newline cannot fill memory. */
	constructor(maxLines: number, maxLineLength = 20_000) {
		this.maxLines = maxLines;
		this.maxLineLength = maxLineLength;
	}

	write(stream: ProgramStream, chunk: string): void {
		const waiting = this.pending[stream];
		let normalized = normalizeNewlines(this.unfinishedEscape[stream] + chunk);
		this.unfinishedEscape[stream] = '';
		const split = splitUnfinishedEscape(normalized);
		if (split.unfinished.length > 0 && split.unfinished.length <= longestUnfinishedEscape) {
			this.unfinishedEscape[stream] = split.unfinished;
			normalized = split.complete;
		}
		if (normalized === '') return;
		let style = this.running[stream];
		if (waiting.returnWaiting) {
			waiting.returnWaiting = false;
			if (!normalized.startsWith('\n')) this.join(waiting, '\r', style);
		}
		const endsWithReturn = normalized.endsWith('\r');
		if (endsWithReturn) normalized = normalized.slice(0, -1);
		const pieces = normalized.split('\n');
		const last = pieces.pop() ?? '';
		// Every line keeps the colors it began with, so it shows right even when older lines are gone.
		const started: AnsiStyle[] = [];
		for (const piece of [...pieces, last]) {
			started.push(style);
			style = endStyle(piece, style);
		}
		this.running[stream] = style;
		if (pieces.length === 0) {
			this.join(waiting, last, started[0] ?? {});
		} else {
			this.join(waiting, pieces[0] ?? '', started[0] ?? {});
			if (!waiting.dropped)
				this.append(
					{ stream, text: this.withStart(waiting.start, waiting.text) },
					waiting.order,
				);
			this.pending[stream] = emptyPending();
			for (let index = 1; index < pieces.length; index++) {
				this.append({
					stream,
					text: this.withStart(
						started[index] ?? {},
						this.clip(pieces[index] ?? '', started[index] ?? {}),
					),
				});
				if (index % evictEvery === 0) this.evict();
			}
			// The tail is the newest line, so it starts after the finished ones above.
			this.join(this.pending[stream], last, started[pieces.length] ?? {});
		}
		this.pending[stream].returnWaiting = endsWithReturn;
		this.evict();
	}

	/** The start of a color code that the stream has not finished writing, or ''. */
	unfinishedEscapeOf(stream: ProgramStream): string {
		return this.unfinishedEscape[stream];
	}

	/** The code that sets the colors a stream ends in, or '' when it ends plain. */
	endingStyleCodes(stream: ProgramStream): string {
		return styleCodes(this.running[stream]);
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
			if (text !== '')
				partial.push({ stream, text: this.withStart(this.pending[stream].start, text) });
		}
		// Finished lines keep the order they were finished in. A pending line keeps the age it
		// had when it started, so eviction goes by age and display by finishing order.
		const finished = this.completed.slice(this.start).filter((entry) => !entry.evicted);
		return [...finished.map((entry) => entry.line), ...partial];
	}

	endsWithPartialLine(): boolean {
		return this.countPending() > 0;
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

	private clip(text: string, start: AnsiStyle = {}): string {
		// The color codes a saved line starts with are not part of what the limit counts.
		const { lead, rest } = this.splitLead(text, start);
		return rest.length > this.maxLineLength
			? this.closed(`${lead}${firstCharactersOf(rest, this.maxLineLength)}${ellipsis}`, start)
			: `${lead}${rest}`;
	}

	/**
	 * Splits off the color codes a line starts with. A program can send any number of them, so a long
	 * run is replaced by the one code that gives the same colors, and the prefix stays short.
	 */
	private splitLead(text: string, start: AnsiStyle): { lead: string; rest: string } {
		const end = leadingCodes(text);
		const lead = text.slice(0, end);
		return {
			lead:
				lead.length > longestLead
					? `${resetCode}${styleCodes(endStyle(lead, start))}`
					: lead,
			rest: text.slice(end),
		};
	}

	/** Adds text to an unfinished line. Past the length limit the rest of the line is ignored. */
	private join(line: PendingLine, text: string, style: AnsiStyle): void {
		if (line.cut || line.dropped || text === '') return;
		if (line.text === '') {
			const { lead, rest } = this.splitLead(text, style);
			line.lead = lead.length;
			line.text = lead;
			text = rest;
		}
		const room = this.maxLineLength - (line.text.length - line.lead);
		if (text.length <= room) {
			line.text += text;
		} else {
			line.text += `${firstCharactersOf(text, room)}${ellipsis}`;
			line.cut = true;
		}
		if (line.order === 0) {
			line.order = ++this.lineCount;
			line.start = style;
		}
		if (line.cut) line.text = this.closed(line.text, line.start);
	}

	private flushPending(): void {
		for (const stream of ['stdout', 'stderr'] as const) {
			const line = this.pending[stream];
			if (line.dropped) continue;
			this.pending[stream] = emptyPending();
			if (line.text !== '')
				this.append({ stream, text: this.withStart(line.start, line.text) }, line.order);
		}
	}

	private countPending(): number {
		return (
			(this.pending.stdout.text === '' ? 0 : 1) + (this.pending.stderr.text === '' ? 0 : 1)
		);
	}

	/**
	 * Pending lines are shown too, so they count against the limit like finished ones.
	 * The oldest line of all goes first. An evicted pending line stays dropped until its newline.
	 */
	private evict(): void {
		let total = this.live + this.countPending();
		while (total > this.maxLines) {
			const oldest = this.oldestPending();
			const finished = this.oldestFinished();
			if (
				finished !== undefined &&
				(oldest === undefined || finished.order < this.pending[oldest].order)
			) {
				finished.evicted = true;
				this.live--;
				this.skipEvicted();
			} else if (oldest !== undefined) {
				this.pending[oldest] = { ...emptyPending(), dropped: true };
			} else {
				break;
			}
			this.droppedLines++;
			total--;
		}
		if (this.start > this.maxLines) {
			this.completed.splice(0, this.start);
			this.head = Math.max(0, this.head - this.start);
			this.start = 0;
		}
	}

	/** Ends a clipped line with a reset when its colors would run on into the next line. */
	private closed(text: string, start: AnsiStyle): string {
		if (!text.includes(escapeCharacter) && styleCodes(start) === '') return text;
		return styleCodes(endStyle(text, start)) === '' ? text : `${text}${resetCode}`;
	}

	/** A line starts with the code that gives it its colors, so it never depends on older lines. */
	private withStart(start: AnsiStyle, text: string): string {
		const codes = styleCodes(start);
		return codes === '' ? text : `${codes}${text}`;
	}

	private skipEvicted(): void {
		while (this.completed[this.start]?.evicted) this.start++;
		if (this.head < this.start) this.head = this.start;
		while (
			this.completed[this.head] !== undefined &&
			this.isSkipped(this.completed[this.head])
		) {
			this.head++;
		}
	}

	private isSkipped(entry: CompletedLine | undefined): boolean {
		return entry === undefined || entry.evicted || entry.late;
	}

	/** The finished line with the lowest number. */
	private oldestFinished(): CompletedLine | undefined {
		let best = this.completed[this.head];
		if (best !== undefined && this.isSkipped(best)) best = undefined;
		this.lateLines = this.lateLines.filter((entry) => !entry.evicted);
		for (const entry of this.lateLines) {
			if (best === undefined || entry.order < best.order) best = entry;
		}
		return best;
	}

	private oldestPending(): ProgramStream | undefined {
		const streams = (['stdout', 'stderr'] as const).filter(
			(stream) => this.pending[stream].text !== '',
		);
		return streams.sort((a, b) => this.pending[a].order - this.pending[b].order)[0];
	}

	/** A line that started earlier keeps its number from then. A new one takes the next. */
	private append(line: LogLine, order = 0): void {
		const kept = order > 0 ? order : ++this.lineCount;
		const late = kept < this.newestOrder;
		this.newestOrder = Math.max(this.newestOrder, kept);
		const entry: CompletedLine = { line, order: kept, evicted: false, late };
		this.completed.push(entry);
		if (late) this.lateLines.push(entry);
		this.live++;
		this.skipEvicted();
	}
}
