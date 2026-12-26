import { colorCodeNumbers, terminalEscapeCode } from './patterns';

export type AnsiColor =
	/** One of the 16 standard colors, 0 to 15. */
	| { kind: 'palette'; index: number }
	/** Any other color, as `#rrggbb`. */
	| { kind: 'rgb'; hex: string };

export interface AnsiStyle {
	foreground?: AnsiColor;
	background?: AnsiColor;
	bold?: boolean;
	dim?: boolean;
	italic?: boolean;
	underline?: boolean;
	inverse?: boolean;
}

export interface AnsiSegment {
	text: string;
	style: AnsiStyle;
}

const hex = (value: number) => value.toString(16).padStart(2, '0');
const clamp = (value: number) => Math.min(255, Math.max(0, value));

/** The color of an entry of the 256 color table. */
function fromTable(index: number): AnsiColor | undefined {
	if (!Number.isInteger(index) || index < 0 || index > 255) return undefined;
	if (index < 16) return { kind: 'palette', index };
	if (index >= 232) {
		const level = hex(8 + (index - 232) * 10);
		return { kind: 'rgb', hex: `#${level}${level}${level}` };
	}
	const cube = index - 16;
	const channel = (step: number) => (step === 0 ? 0 : 55 + step * 40);
	const red = channel(Math.floor(cube / 36));
	const green = channel(Math.floor(cube / 6) % 6);
	const blue = channel(cube % 6);
	return { kind: 'rgb', hex: `#${hex(red)}${hex(green)}${hex(blue)}` };
}

const numberOf = (part: string | undefined): number => Number(part || 0);

/** The color after 38 or 48, from the numbers that follow it, or undefined when they do not make one. */
function extendedColor(mode: number | undefined, values: number[]): AnsiColor | undefined {
	if (mode === 5) return fromTable(values[0] ?? -1);
	if (mode === 2 && values.length >= 3) {
		const [red = 0, green = 0, blue = 0] = values.slice(-3).map(clamp);
		return { kind: 'rgb', hex: `#${hex(red)}${hex(green)}${hex(blue)}` };
	}
	return undefined;
}

/** Applies the numbers of one color code to a style. Unknown or broken numbers are ignored. */
export function applyColorCode(style: AnsiStyle, numbers: string): AnsiStyle {
	const next: AnsiStyle = { ...style };
	const groups = numbers === '' ? ['0'] : numbers.split(';');
	for (let position = 0; position < groups.length; position++) {
		const parts = (groups[position] ?? '').split(':');
		const code = numberOf(parts[0]);
		if (parts.length > 1) {
			// A group with colons carries its own values, such as `4:3` or `38:2::255:0:0`.
			if (code === 4) {
				if (numberOf(parts[1]) === 0) delete next.underline;
				else next.underline = true;
			} else if (code === 38 || code === 48) {
				const color = extendedColor(
					numberOf(parts[1]),
					parts
						.slice(2)
						.filter((part) => part !== '')
						.map(numberOf),
				);
				if (color) next[code === 38 ? 'foreground' : 'background'] = color;
			}
			continue;
		}
		if (code === 38 || code === 48) {
			const mode = numberOf(groups[position + 1]);
			const used = mode === 5 ? 1 : mode === 2 ? 3 : 0;
			const values = groups.slice(position + 2, position + 2 + used).map(numberOf);
			const color = used === values.length ? extendedColor(mode, values) : undefined;
			if (color) next[code === 38 ? 'foreground' : 'background'] = color;
			position += 1 + used;
			continue;
		}
		applySimple(next, code);
	}
	return next;
}

function applySimple(next: AnsiStyle, code: number): void {
	if (code === 0) {
		for (const key of Object.keys(next)) delete next[key as keyof AnsiStyle];
	} else if (code === 1) next.bold = true;
	else if (code === 2) next.dim = true;
	else if (code === 3) next.italic = true;
	else if (code === 4) next.underline = true;
	else if (code === 7) next.inverse = true;
	else if (code === 22) {
		delete next.bold;
		delete next.dim;
	} else if (code === 23) delete next.italic;
	else if (code === 24) delete next.underline;
	else if (code === 27) delete next.inverse;
	else if (code >= 30 && code <= 37) next.foreground = { kind: 'palette', index: code - 30 };
	else if (code >= 90 && code <= 97) next.foreground = { kind: 'palette', index: code - 82 };
	else if (code >= 40 && code <= 47) next.background = { kind: 'palette', index: code - 40 };
	else if (code >= 100 && code <= 107) next.background = { kind: 'palette', index: code - 92 };
	else if (code === 39) delete next.foreground;
	else if (code === 49) delete next.background;
}

const sameColor = (a: AnsiColor | undefined, b: AnsiColor | undefined): boolean =>
	a === b ||
	(a !== undefined &&
		b !== undefined &&
		(a.kind === 'palette'
			? b.kind === 'palette' && a.index === b.index
			: b.kind === 'rgb' && a.hex === b.hex));

function sameStyle(a: AnsiStyle, b: AnsiStyle): boolean {
	return (
		a === b ||
		(sameColor(a.foreground, b.foreground) &&
			sameColor(a.background, b.background) &&
			Boolean(a.bold) === Boolean(b.bold) &&
			Boolean(a.dim) === Boolean(b.dim) &&
			Boolean(a.italic) === Boolean(b.italic) &&
			Boolean(a.underline) === Boolean(b.underline) &&
			Boolean(a.inverse) === Boolean(b.inverse))
	);
}

/**
 * Splits text into runs that share one style. Color codes change the style, every other
 * escape code is dropped. `style` is where the text starts. `ended` is where it ends.
 * A code cut off at the end must be removed by the caller first.
 */
export function parseAnsi(
	text: string,
	style: AnsiStyle,
): { segments: AnsiSegment[]; ended: AnsiStyle } {
	const segments: AnsiSegment[] = [];
	let current = style;
	let last = 0;
	const add = (end: number) => {
		if (end <= last) return;
		const previous = segments.at(-1);
		// A dropped code between two runs of one style must not split them.
		if (previous && sameStyle(previous.style, current)) previous.text += text.slice(last, end);
		else segments.push({ text: text.slice(last, end), style: current });
	};
	for (const match of text.matchAll(terminalEscapeCode)) {
		add(match.index);
		last = match.index + match[0].length;
		const numbers = colorCodeNumbers.exec(match[0])?.[1];
		if (numbers !== undefined) current = applyColorCode(current, numbers);
	}
	add(text.length);
	return { segments, ended: current };
}

/** The style after `text`, without building the runs. For text that is never shown. */
export function endStyle(text: string, style: AnsiStyle): AnsiStyle {
	let current = style;
	for (const match of text.matchAll(terminalEscapeCode)) {
		const numbers = colorCodeNumbers.exec(match[0])?.[1];
		if (numbers !== undefined) current = applyColorCode(current, numbers);
	}
	return current;
}

/** An escape code that sets exactly this style, or '' for the plain style. */
export function styleCodes(style: AnsiStyle): string {
	const numbers: string[] = [];
	if (style.bold) numbers.push('1');
	if (style.dim) numbers.push('2');
	if (style.italic) numbers.push('3');
	if (style.underline) numbers.push('4');
	if (style.inverse) numbers.push('7');
	const colorNumbers = (color: AnsiColor, base: number, bright: number, extended: number) => {
		if (color.kind === 'palette') {
			return [String(color.index < 8 ? base + color.index : bright + color.index - 8)];
		}
		const channels = [1, 3, 5].map((offset) =>
			parseInt(color.hex.slice(offset, offset + 2), 16),
		);
		return [String(extended), '2', ...channels.map(String)];
	};
	if (style.foreground) numbers.push(...colorNumbers(style.foreground, 30, 90, 38));
	if (style.background) numbers.push(...colorNumbers(style.background, 40, 100, 48));
	return numbers.length === 0 ? '' : `\u001b[${numbers.join(';')}m`;
}
