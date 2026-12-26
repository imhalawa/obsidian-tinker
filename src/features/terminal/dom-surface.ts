import type { OutputSurface } from './output-surface';
import {
	normalizeNewlines,
	endStyle,
	parseAnsi,
	styleCodes,
	skipEscapeRest,
	splitUnfinishedEscape,
	stripAnsi,
	type AnsiColor,
	type AnsiStyle,
} from '../../text';

export interface DomSurfaceOptions {
	maxLines: number;
	/** True wraps long lines. False keeps each line whole and scrolls sideways. */
	wrap?: boolean;
	/** Longest line shown. The rest of a longer line is cut, so one endless line cannot fill memory. */
	maxLineLength?: number;
}

export { stripAnsi };

type Stream = 'stdout' | 'stderr' | 'input';

interface OpenLine {
	element: HTMLElement;
	stream: Stream;
	length: number;
	cut: boolean;
	/** True when the last shown character is a high surrogate waiting for its pair. */
	endsInHighSurrogate: boolean;
}

const defaultMaxLineLength = 20_000;

const escapeCharacter = String.fromCharCode(27);

/** The end of the escape code that starts at `start`, or the end of the text when it is cut short. */
function escapeEnd(text: string, start: number): number {
	if (text[start + 1] !== '[') {
		// A bare escape before a line break or carriage return ends there, so those stay in the text.
		return text.charCodeAt(start + 1) < 0x20 ? start + 1 : Math.min(start + 2, text.length);
	}
	for (let index = start + 2; index < text.length; index++) {
		const code = text.charCodeAt(index);
		if (code >= 0x40 && code <= 0x7e) return index + 1;
		// Only parameter and intermediate characters belong to a code. A line break or any other
		// control character ends it unfinished and stays in the text.
		if (code < 0x20 || code > 0x3f) return index;
	}
	return text.length;
}

/**
 * Keeps about `limit` visible characters of each line, never cutting an escape code. A carriage
 * return starts the count again, since what follows draws over the line. Past the limit only the
 * colors are followed, and a cut line ends with the codes that give the colors it would have ended with.
 */
function capLines(text: string, limit: number, start: AnsiStyle): string {
	if (text.length <= limit) return text;
	let style = start;
	return text
		.split('\n')
		.map((line) => {
			if (line.length <= limit) {
				style = endStyle(line, style);
				return line;
			}
			let kept = '';
			let visible = 0;
			let cut = false;
			let droppedCode = false;
			let index = 0;
			while (index < line.length) {
				if (line[index] === escapeCharacter) {
					const end = escapeEnd(line, index);
					const code = line.slice(index, end);
					style = endStyle(code, style);
					if (cut) droppedCode = true;
					else kept += code;
					index = end;
				} else if (line[index] === '\r') {
					// What follows draws over the line, so it needs the colors tracked past the cap.
					if (droppedCode) kept += `${escapeCharacter}[0m${styleCodes(style)}`;
					droppedCode = false;
					kept += '\r';
					visible = 0;
					cut = false;
					index++;
				} else {
					if (!cut && visible >= limit) cut = true;
					if (!cut) {
						kept += line[index];
						visible++;
					}
					index++;
				}
			}
			return droppedCode ? `${kept}${escapeCharacter}[0m${styleCodes(style)}` : kept;
		})
		.join('\n');
}
const compactAfter = 1000;
/** A color or cursor code is short. A longer unfinished one is noise, not worth keeping. */
const longestUnfinishedEscape = 64;
const cutMarker = '…';

/** True when cutting the text at `index` would split a surrogate pair. */
function splitsPair(text: string, index: number): boolean {
	const before = text.charCodeAt(index - 1);
	const after = text.charCodeAt(index);
	return before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff;
}

function isHighSurrogate(code: number): boolean {
	return code >= 0xd800 && code <= 0xdbff;
}

function isLowSurrogate(code: number): boolean {
	return code >= 0xdc00 && code <= 0xdfff;
}

/** Shows program output as lines of text in an element the plugin owns. */
export function createDomSurface(
	container: HTMLElement,
	options: DomSurfaceOptions,
): OutputSurface & { setWrap(wrap: boolean): void } {
	const document = container.ownerDocument;
	const maxLineLength = options.maxLineLength ?? defaultMaxLineLength;
	const root = document.createElement('div');
	root.className = options.wrap === false ? 'tinker-output tinker-nowrap' : 'tinker-output';
	root.setAttribute('role', 'log');
	root.setAttribute('tabindex', '0');
	root.setAttribute('aria-live', 'off');
	container.append(root);

	let shown: HTMLElement[] = [];
	let first = 0;
	let dropped = 0;
	let notice: HTMLElement | null = null;
	let open: OpenLine | null = null;
	let returnPending = false;
	const unfinishedEscape: Record<Stream, string> = { stdout: '', stderr: '', input: '' };
	/** True after a too long escape code was discarded and its end has not arrived yet. */
	const skippingEscape: Record<Stream, boolean> = { stdout: false, stderr: false, input: false };

	/** Drops the end of a discarded escape code from the start of a chunk. */
	const withoutEscapeRest = (stream: Stream, text: string): string => {
		if (!skippingEscape[stream]) return text;
		const { rest, finished } = skipEscapeRest(text);
		skippingEscape[stream] = !finished;
		return rest;
	};

	/** The colors and marks of each program stream carry over from one chunk to the next. */
	const styles: Record<Stream, AnsiStyle> = { stdout: {}, stderr: {}, input: {} };

	const colorClass = (kind: 'fg' | 'bg', color: AnsiColor | undefined, span: HTMLElement) => {
		if (!color) return '';
		if (color.kind === 'palette') return `tinker-${kind}-${color.index}`;
		span.style.setProperty(`--tinker-${kind}`, color.hex);
		return `tinker-${kind}-rgb`;
	};

	const classesFor = (stream: Stream, style: AnsiStyle, span: HTMLElement): string => {
		// Inverse swaps the two colors. Without a color of its own, a side takes the theme's.
		const foreground = style.inverse ? style.background : style.foreground;
		const background = style.inverse ? style.foreground : style.background;
		return [
			stream === 'stderr' ? 'tinker-stderr' : stream === 'input' ? 'tinker-input-echo' : '',
			style.bold ? 'tinker-bold' : '',
			style.dim ? 'tinker-dim' : '',
			style.italic ? 'tinker-italic' : '',
			style.underline ? 'tinker-underline' : '',
			colorClass('fg', foreground, span) || (style.inverse ? 'tinker-fg-inverse' : ''),
			colorClass('bg', background, span) || (style.inverse ? 'tinker-bg-inverse' : ''),
			style.inverse && background?.kind === 'palette' ? 'tinker-bg-solid' : '',
		]
			.filter(Boolean)
			.join(' ');
	};

	const newLine = (): HTMLElement => {
		const element = document.createElement('div');
		element.className = 'tinker-line';
		root.append(element);
		shown.push(element);
		return element;
	};

	const showDropped = () => {
		if (dropped === 0) return;
		if (!notice) {
			notice = document.createElement('div');
			notice.className = 'tinker-dropped';
			root.prepend(notice);
		}
		notice.textContent = `${dropped} earlier line${dropped === 1 ? '' : 's'} dropped`;
	};

	const trim = () => {
		while (shown.length - first > options.maxLines) {
			const oldest = shown[first];
			first++;
			dropped++;
			if (oldest === open?.element) open = null;
			oldest?.remove();
		}
		if (first > compactAfter) {
			shown = shown.slice(first);
			first = 0;
		}
		showDropped();
	};

	/** Typed text must show, so it starts its own line when the open one is cut or full. */
	const continuesOpenLine = (stream: Stream): boolean => {
		if (open === null) return false;
		if (stream !== 'input') return open.stream === stream;
		return !open.cut && open.length < maxLineLength;
	};

	const append = (stream: Stream, chunk: string, style: AnsiStyle) => {
		let text = chunk;
		if (!continuesOpenLine(stream)) open = null;
		const line = open ?? {
			element: newLine(),
			stream,
			length: 0,
			cut: false,
			endsInHighSurrogate: false,
		};
		open = line;
		if (text === '') return;
		if (returnPending && stream !== 'input') {
			line.element.textContent = '';
			line.length = 0;
			line.cut = false;
			line.endsInHighSurrogate = false;
		}
		if (stream !== 'input') returnPending = false;
		if (line.cut) return;
		if (line.endsInHighSurrogate && isLowSurrogate(text.charCodeAt(0))) {
			// Finish the emoji even when it passes the limit by one.
			const half = document.createElement('span');
			half.textContent = text.slice(0, 1);
			line.element.append(half);
			line.length += 1;
			line.endsInHighSurrogate = false;
			text = text.slice(1);
			if (text === '') return;
		}
		const room = maxLineLength - line.length;
		const cut = text.length > room;
		// An emoji that already passed the limit leaves no room, so keep nothing.
		const kept = cut ? Math.max(0, room - (splitsPair(text, room) ? 1 : 0)) : text.length;
		const span = document.createElement('span');
		span.className = classesFor(stream, style, span);
		span.textContent =
			room <= 0 ? cutMarker : cut ? `${text.slice(0, kept)}${cutMarker}` : text;
		line.element.append(span);
		line.cut = cut || room <= 0;
		line.length += cut ? kept : room <= 0 ? 0 : text.length;
		line.endsInHighSurrogate = !line.cut && isHighSurrogate(text.charCodeAt(text.length - 1));
	};

	// The draft is typed text that is not sent yet. It sits at the end of the open line.
	let draftText: string | null = null;
	const draft = document.createElement('span');
	draft.className = 'tinker-draft';
	draft.setAttribute('aria-hidden', 'true');
	const draftValue = document.createElement('span');
	const caret = document.createElement('span');
	caret.className = 'tinker-caret';
	draft.append(draftValue, caret);
	const draftLine = document.createElement('div');
	draftLine.className = 'tinker-line';
	const detachDraft = () => {
		draft.remove();
		draftLine.remove();
	};
	/** Shows only the end of a very long draft. The text field still holds all of it. */
	const visibleDraft = (text: string): string => {
		if (text.length <= maxLineLength) return text;
		let tail = text.slice(-maxLineLength);
		const first = tail.charCodeAt(0);
		if (first >= 0xdc00 && first <= 0xdfff) tail = tail.slice(1);
		return `…${tail}`;
	};

	/**
	 * Without wrapping, a long draft can run past the right edge. Only this box moves.
	 * scrollIntoView would also scroll the note around it.
	 */
	const keepCaretInView = () => {
		const caretBox = caret.getBoundingClientRect();
		const rootBox = root.getBoundingClientRect();
		// The visible part excludes the border and a vertical scrollbar.
		const visibleLeft = rootBox.left + root.clientLeft;
		const visibleRight = visibleLeft + root.clientWidth;
		if (caretBox.right > visibleRight) root.scrollLeft += caretBox.right - visibleRight;
		else if (caretBox.left < visibleLeft) root.scrollLeft -= visibleLeft - caretBox.left;
	};

	const placeDraft = () => {
		detachDraft();
		if (draftText === null) return;
		draftValue.textContent = visibleDraft(draftText);
		// The draft sits where the committed input would: on the open line only if it continues it.
		if (open && continuesOpenLine('input')) {
			open.element.append(draft);
		} else {
			draftLine.append(draft);
			root.append(draftLine);
		}
	};

	/**
	 * A chunk with more lines than the surface keeps is cut before any of it is drawn, so a flood
	 * of output costs no more than the lines that stay. Returns the cut part and the rest.
	 */
	const cutOldLines = (stream: Stream, text: string): { head: string; tail: string } => {
		const worthKeeping = options.maxLines + 1;
		const pieces = normalizeNewlines(text).split('\n');
		if (pieces.length <= worthKeeping) return { head: '', tail: text };
		const cut = pieces.length - worthKeeping;
		// The open line is dropped later by `trim`, which counts it.
		dropped += cut - (continuesOpenLine(stream) ? 1 : 0);
		open = null;
		returnPending = false;
		return {
			head: `${pieces.slice(0, cut).join('\n')}\n`,
			tail: pieces.slice(cut).join('\n'),
		};
	};

	/** Shows text of one style that has no escape codes left in it. */
	const writeText = (stream: Stream, text: string, style: AnsiStyle) => {
		const pieces = normalizeNewlines(text).split('\n');
		pieces.forEach((piece, index) => {
			const isLast = index === pieces.length - 1;
			if (piece === '' && isLast) return;
			piece.split('\r').forEach((part, partIndex) => {
				if (partIndex > 0) returnPending = true;
				append(stream, part, style);
			});
			if (!isLast) {
				open = null;
				returnPending = false;
			}
		});
	};

	const stickToBottom = () => root.scrollTop + root.clientHeight >= root.scrollHeight - 4;

	return {
		write(stream, rawText) {
			const follow = stickToBottom();
			detachDraft();
			const { complete, unfinished } = splitUnfinishedEscape(
				unfinishedEscape[stream] + withoutEscapeRest(stream, rawText),
			);
			const tooLong = unfinished.length > longestUnfinishedEscape;
			if (tooLong) skippingEscape[stream] = true;
			unfinishedEscape[stream] = tooLong ? '' : unfinished;
			const text = stream === 'input' ? stripAnsi(complete) : complete;
			const { head, tail } = cutOldLines(stream, text);
			// The cut lines are never shown, but their colors still apply to what follows.
			if (head !== '') styles[stream] = endStyle(head, styles[stream]);
			// Text past the line limit is never shown, so it is not parsed into runs. Its colors still count.
			const ended = endStyle(tail, styles[stream]);
			const { segments } = parseAnsi(
				capLines(tail, maxLineLength * 2, styles[stream]),
				styles[stream],
			);
			styles[stream] = stream === 'input' ? {} : ended;
			for (const segment of segments) writeText(stream, segment.text, segment.style);
			trim();
			placeDraft();
			if (follow) {
				root.scrollTop = root.scrollHeight;
				if (draftText !== null) keepCaretInView();
			}
		},
		setDraft(text) {
			draftText = text;
			placeDraft();
			// Typing must always be seen, even when the output was scrolled up.
			if (text !== null) {
				root.scrollTop = root.scrollHeight;
				keepCaretInView();
			}
		},
		setDraft(text) {
			draftText = text;
			placeDraft();
			// Typing must always be seen, even when the output was scrolled up.
			if (text !== null) root.scrollTop = root.scrollHeight;
		},
		clear() {
			draftText = null;
			root.textContent = '';
			shown = [];
			first = 0;
			dropped = 0;
			notice = null;
			open = null;
			returnPending = false;
			unfinishedEscape.stdout = '';
			unfinishedEscape.stderr = '';
			unfinishedEscape.input = '';
			skippingEscape.stdout = false;
			skippingEscape.stderr = false;
			skippingEscape.input = false;
			styles.stdout = {};
			styles.stderr = {};
			styles.input = {};
		},
		focus() {
			root.focus();
		},
		setWrap(wrap) {
			root.classList.toggle('tinker-nowrap', !wrap);
		},
		dispose() {
			root.remove();
		},
	};
}
