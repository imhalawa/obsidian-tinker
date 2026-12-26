import { highlightLines, type Highlighter } from './highlighter';
import { createIcon } from './icons';

export interface ReadingCode {
	element: HTMLElement;
	setWrap(wrap: boolean): void;
	setNumbers(numbers: boolean): void;
}

export interface ReadingCodeOptions {
	code: string;
	language: string;
	label: string;
	highlighter: Highlighter | null;
	numbers: boolean;
	wrap: boolean;
	setTooltip: (element: HTMLElement, text: string) => void;
}

const copiedForMilliseconds = 1500;

/**
 * The code of a block drawn by Tinker, one element per line. CSS draws the numbers, so they are
 * never text: selecting or copying gives the code only. The copy button copies the code itself.
 */
export function createReadingCode(document: Document, options: ReadingCodeOptions): ReadingCode {
	const root = document.createElement('div');
	root.className = 'tinker-code';
	root.setAttribute('role', 'group');
	root.setAttribute('aria-label', `Code of ${options.label}`);
	const body = document.createElement('div');
	body.className = 'tinker-code-body';
	// Long lines scroll sideways without wrapping, so the keyboard must be able to reach the box.
	body.tabIndex = 0;
	for (const pieces of highlightLines(options.code, options.language, options.highlighter)) {
		const row = document.createElement('div');
		row.className = 'tinker-row';
		const text = document.createElement('span');
		text.className = 'tinker-text';
		for (const piece of pieces) {
			if (piece.classes.length === 0) {
				text.append(piece.text);
				continue;
			}
			const span = document.createElement('span');
			span.className = piece.classes.join(' ');
			span.textContent = piece.text;
			text.append(span);
		}
		// An empty line still needs its height.
		if (pieces.length === 0) text.append(document.createElement('br'));
		row.append(text);
		body.append(row);
	}
	const copy = document.createElement('button');
	copy.type = 'button';
	copy.className = 'tinker-copy';
	copy.setAttribute('aria-label', 'Copy code');
	copy.append(createIcon(document, 'copy'));
	options.setTooltip(copy, 'Copy code');
	const view = document.defaultView;
	let reset: number | undefined;
	const say = (words: string) => {
		copy.setAttribute('aria-label', words);
		options.setTooltip(copy, words);
	};
	copy.addEventListener('click', () => {
		// The clipboard may be missing, so the call itself is part of the attempt.
		void Promise.resolve()
			.then(() => view?.navigator.clipboard.writeText(options.code))
			.then(
				() => say('Copied'),
				() => say('Could not copy'),
			);
		view?.clearTimeout(reset);
		reset = view?.setTimeout(() => say('Copy code'), copiedForMilliseconds);
	});
	// The code comes first, so a screen reader reads it before the button and the bar.
	root.append(body, copy);
	const setWrap = (wrap: boolean) => root.classList.toggle('tinker-nowrap', !wrap);
	setWrap(options.wrap);
	const setNumbers = (numbers: boolean) => root.classList.toggle('tinker-numbered', numbers);
	setNumbers(options.numbers);
	return { element: root, setWrap, setNumbers };
}
