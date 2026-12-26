// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { createDomSurface, stripAnsi } from '../../../src/features/terminal';

function setup(maxLines = 100, wrap = true) {
	const container = document.createElement('div');
	document.body.append(container);
	const surface = createDomSurface(container, { maxLines, wrap });
	const lines = () =>
		[...container.querySelectorAll('.tinker-line')].map((line) => line.textContent);
	return { container, surface, lines };
}

describe('stripAnsi', () => {
	it.each([
		['colors', '\u001b[31mred\u001b[0m', 'red'],
		['cursor moves', 'a\u001b[2Kb', 'ab'],
		['plain text', 'plain', 'plain'],
		['an unfinished escape at the end', 'a\u001b[', 'a'],
	])('removes %s', (_name, text, expected) => {
		expect(stripAnsi(text)).toBe(expected);
	});
});

describe('DOM output surface', () => {
	it('shows whole lines', () => {
		const { surface, lines } = setup();
		surface.write('stdout', 'a\nb\n');
		expect(lines()).toEqual(['a', 'b']);
	});

	it('joins a line that arrives in pieces', () => {
		const { surface, lines } = setup();
		surface.write('stdout', 'hel');
		surface.write('stdout', 'lo\n');
		expect(lines()).toEqual(['hello']);
	});

	it('shows a prompt without a newline at once', () => {
		const { surface, lines } = setup();
		surface.write('stdout', 'name? ');
		expect(lines()).toEqual(['name? ']);
	});

	it('puts typed input after the prompt on the same line', () => {
		const { surface, lines, container } = setup();
		surface.write('stdout', 'name? ');
		surface.write('input', 'Mo\n');
		surface.write('stdout', 'hi Mo\n');
		expect(lines()).toEqual(['name? Mo', 'hi Mo']);
		expect(container.querySelector('.tinker-input-echo')?.textContent).toBe('Mo');
	});

	it('marks error lines', () => {
		const { surface, container } = setup();
		surface.write('stderr', 'bad\n');
		expect(container.querySelector('.tinker-line .tinker-stderr')?.textContent).toBe('bad');
	});

	it('starts a new line when the other stream writes in the middle of a line', () => {
		const { surface, lines } = setup();
		surface.write('stdout', 'out ');
		surface.write('stderr', 'err\n');
		surface.write('stdout', 'more\n');
		expect(lines()).toEqual(['out ', 'err', 'more']);
	});

	it('removes colors and cursor codes', () => {
		const { surface, lines } = setup();
		surface.write('stdout', '\u001b[32mok\u001b[0m\n');
		expect(lines()).toEqual(['ok']);
	});

	it('treats a carriage return as overwriting the line, like a progress bar', () => {
		const { surface, lines } = setup();
		surface.write('stdout', '10%\r50%\r100%\n');
		expect(lines()).toEqual(['100%']);
	});

	it('treats a windows line ending as one break', () => {
		const { surface, lines } = setup();
		surface.write('stdout', 'a\r\nb\r\n');
		expect(lines()).toEqual(['a', 'b']);
	});

	it('keeps only the last lines and says how many were dropped', () => {
		const { surface, lines, container } = setup(3);
		surface.write('stdout', '1\n2\n3\n4\n5\n');
		expect(lines()).toEqual(['3', '4', '5']);
		expect(container.querySelector('.tinker-dropped')?.textContent).toBe(
			'2 earlier lines dropped',
		);
	});

	it('uses the singular when one line was dropped', () => {
		const { surface, container } = setup(2);
		surface.write('stdout', '1\n2\n3\n');
		expect(container.querySelector('.tinker-dropped')?.textContent).toBe(
			'1 earlier line dropped',
		);
	});

	it('clears everything', () => {
		const { surface, lines, container } = setup(1);
		surface.write('stdout', 'a\nb\n');
		surface.clear();
		expect(lines()).toEqual([]);
		expect(container.querySelector('.tinker-dropped')).toBeNull();
	});

	it('is a log region that can be reached with the keyboard', () => {
		const { container } = setup();
		const log = container.querySelector('.tinker-output');
		expect(log?.getAttribute('role')).toBe('log');
		expect(log?.getAttribute('tabindex')).toBe('0');
		expect(log?.getAttribute('aria-live')).toBe('off');
	});

	it('removes its element when disposed', () => {
		const { surface, container } = setup();
		surface.dispose();
		expect(container.querySelector('.tinker-output')).toBeNull();
	});

	it('handles many lines quickly', () => {
		const { surface, lines } = setup(500);
		surface.write('stdout', 'x\n'.repeat(50000));
		expect(lines()).toHaveLength(500);
	});

	it('hides a color code that is split across two chunks', () => {
		const { surface, lines } = setup();
		surface.write('stdout', 'a\u001b[3');
		surface.write('stdout', '1mred\u001b[0m\n');
		expect(lines()).toEqual(['ared']);
	});

	it('cuts a line without a newline at the length limit', () => {
		const container = document.createElement('div');
		document.body.append(container);
		const surface = createDomSurface(container, { maxLines: 10, maxLineLength: 5 });
		surface.write('stdout', 'abc');
		surface.write('stdout', 'defgh');
		surface.write('stdout', 'ijk');
		expect(container.querySelector('.tinker-line')?.textContent).toBe('abcde…');
	});

	it('puts the draft on its own line when the open line is cut', () => {
		const container = document.createElement('div');
		document.body.append(container);
		const surface = createDomSurface(container, { maxLines: 10, maxLineLength: 5 });
		surface.write('stdout', 'abcdefgh');
		surface.setDraft('x');
		const lines = [...container.querySelectorAll('.tinker-line')];
		expect(lines[0]?.querySelector('.tinker-draft')).toBeNull();
		expect(container.querySelector('.tinker-draft')?.textContent).toContain('x');
	});

	it('does not split an emoji when it cuts a line', () => {
		const container = document.createElement('div');
		document.body.append(container);
		const surface = createDomSurface(container, { maxLines: 10, maxLineLength: 5 });
		surface.write('stdout', 'abcd😀');
		expect(container.querySelector('.tinker-line')?.textContent).toBe('abcd…');
	});

	it('keeps an emoji whole when it is split across two writes at the limit', () => {
		const container = document.createElement('div');
		document.body.append(container);
		const surface = createDomSurface(container, { maxLines: 10, maxLineLength: 5 });
		surface.write('stdout', 'abcd\uD83D');
		surface.write('stdout', '\uDE00');
		expect(container.querySelector('.tinker-line')?.textContent).toBe('abcd😀');
	});

	it('cuts the rest when an emoji crosses the limit in the same write', () => {
		const container = document.createElement('div');
		document.body.append(container);
		const surface = createDomSurface(container, { maxLines: 10, maxLineLength: 5 });
		surface.write('stdout', 'abcd\uD83D');
		surface.write('stdout', '\uDE00x');
		expect(container.querySelector('.tinker-line')?.textContent).toBe('abcd😀…');
		surface.write('stdout', 'more');
		expect(container.querySelector('.tinker-line')?.textContent).toBe('abcd😀…');
	});

	it('cuts the rest when an emoji ends exactly at the limit in the same write', () => {
		const container = document.createElement('div');
		document.body.append(container);
		const surface = createDomSurface(container, { maxLines: 10, maxLineLength: 6 });
		surface.write('stdout', 'abcd\uD83D');
		surface.write('stdout', '\uDE00x');
		expect(container.querySelector('.tinker-line')?.textContent).toBe('abcd😀…');
	});

	it('shows a lone high surrogate at the end of the stream', () => {
		const container = document.createElement('div');
		document.body.append(container);
		const surface = createDomSurface(container, { maxLines: 10, maxLineLength: 5 });
		surface.write('stdout', 'abcd\uD83D');
		expect(container.querySelector('.tinker-line')?.textContent).toBe('abcd\uD83D');
	});

	it('shows typed input after an output line was cut', () => {
		const container = document.createElement('div');
		document.body.append(container);
		const surface = createDomSurface(container, { maxLines: 10, maxLineLength: 5 });
		surface.write('stdout', 'abcdefgh');
		surface.write('input', 'yes');
		expect(
			[...container.querySelectorAll('.tinker-line')].map((line) => line.textContent),
		).toEqual(['abcde…', 'yes']);
	});

	it('shows typed input after output that fills the line exactly', () => {
		const container = document.createElement('div');
		document.body.append(container);
		const surface = createDomSurface(container, { maxLines: 10, maxLineLength: 5 });
		surface.write('stdout', 'abcde');
		surface.write('input', 'yes\n');
		expect(
			[...container.querySelectorAll('.tinker-line')].map((line) => line.textContent),
		).toEqual(['abcde', 'yes']);
	});

	it('counts dropped lines when input follows a cut line', () => {
		const container = document.createElement('div');
		document.body.append(container);
		const surface = createDomSurface(container, { maxLines: 3, maxLineLength: 5 });
		surface.write('stdout', 'abcdefgh');
		surface.write('input', 'a\nb\nc\nd\ne\nf\n');
		expect(container.querySelector('.tinker-dropped')?.textContent).toBe(
			'4 earlier lines dropped',
		);
	});

	it('keeps a pending carriage return when typed input is echoed', () => {
		const { surface, lines } = setup();
		surface.write('stdout', 'Progress 10%\r');
		surface.write('input', 'x');
		surface.write('stdout', 'Progress 20%');
		expect(lines()).toEqual(['Progress 20%']);
	});

	it('says how many lines were dropped, also when one write holds more than fit', () => {
		const container = document.createElement('div');
		document.body.append(container);
		const surface = createDomSurface(container, { maxLines: 3 });
		surface.write('stdout', 'a\nb\nc\nd\ne\nf\ng\n');
		expect(container.querySelector('.tinker-dropped')?.textContent).toBe(
			'4 earlier lines dropped',
		);
		expect(
			[...container.querySelectorAll('.tinker-line')].map((line) => line.textContent),
		).toEqual(['e', 'f', 'g']);
	});

	it('shows the next line after an endless escape code', () => {
		const { surface, lines } = setup();
		surface.write('stdout', `\u001b[${'1'.repeat(10_000)}`);
		surface.write('stdout', '\nhello\n');
		expect(lines().join('')).toContain('hello');
	});

	it('drops a long escape code cut by a newline in the same write', () => {
		const { surface, lines } = setup();
		surface.write('stdout', `\u001b[${'1'.repeat(10_000)}\nhello\n`);
		expect(lines().join('|')).toBe('|hello');
	});

	it('drops a short escape code cut by a newline', () => {
		const { surface, lines } = setup();
		surface.write('stdout', 'a\u001b[12\nhello\n');
		expect(lines()).toEqual(['a', 'hello']);
	});

	it.each([
		['64 characters, kept until it finishes', 62],
		['65 characters, discarded', 63],
	])('hides an escape code of %s', (_name, digits) => {
		const { surface, lines } = setup();
		surface.write('stdout', `\u001b[${'1'.repeat(digits)}`);
		surface.write('stdout', 'mtext\n');
		expect(lines()).toEqual(['text']);
	});

	it('hides the rest of a discarded escape code, also across several chunks', () => {
		const { surface, lines } = setup();
		surface.write('stdout', `\u001b[${'1'.repeat(10_000)}`);
		surface.write('stdout', '1111');
		surface.write('stdout', '1m');
		surface.write('stdout', 'ok\n');
		expect(lines()).toEqual(['ok']);
	});

	it('adds the cut marker once when a chunk fills the line exactly', () => {
		const container = document.createElement('div');
		document.body.append(container);
		const surface = createDomSurface(container, { maxLines: 10, maxLineLength: 5 });
		surface.write('stdout', 'abcde');
		surface.write('stdout', 'f');
		surface.write('stdout', 'g');
		expect(container.querySelector('.tinker-line')?.textContent).toBe('abcde…');
	});

	it('does not count the open line twice when one write holds more than fit', () => {
		const container = document.createElement('div');
		document.body.append(container);
		const surface = createDomSurface(container, { maxLines: 3 });
		surface.write('stdout', 'x');
		surface.write('stdout', 'a\nb\nc\nd\ne\nf\n');
		expect(container.querySelector('.tinker-dropped')?.textContent).toBe(
			'3 earlier lines dropped',
		);
	});

	it('clears everything including a half-written escape code', () => {
		const { surface, lines } = setup();
		surface.write('stdout', 'a\u001b[');
		surface.clear();
		surface.write('stdout', 'b\n');
		expect(lines()).toEqual(['b']);
	});

	it('wraps long lines unless told not to', () => {
		expect(setup(100, true).container.querySelector('.tinker-nowrap')).toBeNull();
		expect(setup(100, false).container.querySelector('.tinker-nowrap')).not.toBeNull();
	});

	describe('colors', () => {
		const esc = String.fromCharCode(27);
		const spans = (container: HTMLElement) => [
			...container.querySelectorAll('.tinker-line span'),
		];

		it('shows a colored word with a color class and no code in the text', () => {
			const { surface, container, lines } = setup();
			surface.write('stdout', `a ${esc}[31mred${esc}[0m b\n`);
			expect(lines()).toEqual(['a red b']);
			expect(spans(container).map((span) => span.className)).toEqual(['', 'tinker-fg-1', '']);
		});

		it('keeps the color when the text of one line arrives in pieces', () => {
			const { surface, container, lines } = setup();
			surface.write('stdout', `${esc}[32mgre`);
			surface.write('stdout', 'en\n');
			expect(lines()).toEqual(['green']);
			expect(spans(container).every((span) => span.className === 'tinker-fg-2')).toBe(true);
		});

		it('keeps the color over a line break until it is reset', () => {
			const { surface, container } = setup();
			surface.write('stdout', `${esc}[1;34mone\ntwo${esc}[0m\nthree\n`);
			expect(spans(container).map((span) => span.className)).toEqual([
				'tinker-bold tinker-fg-4',
				'tinker-bold tinker-fg-4',
				'',
			]);
		});

		it('handles a code split between two chunks', () => {
			const { surface, container, lines } = setup();
			surface.write('stdout', `x${esc}[3`);
			surface.write('stdout', '1my\n');
			expect(lines()).toEqual(['xy']);
			expect(spans(container).at(-1)?.className).toBe('tinker-fg-1');
		});

		it('sets other colors through a custom property, not a class', () => {
			const { surface, container } = setup();
			surface.write('stdout', `${esc}[38;2;18;52;86mx${esc}[0m\n`);
			const span = spans(container)[0] as HTMLElement;
			expect(span.className).toBe('tinker-fg-rgb');
			expect(span.style.getPropertyValue('--tinker-fg')).toBe('#123456');
		});

		it('keeps styles apart for output and error text', () => {
			const { surface, container } = setup();
			surface.write('stdout', `${esc}[31mout`);
			surface.write('stderr', 'err\n');
			expect(spans(container).map((span) => span.className)).toEqual([
				'tinker-fg-1',
				'tinker-stderr',
			]);
		});

		it('swaps the colors for inverse instead of dropping them', () => {
			const { surface, container } = setup();
			surface.write('stdout', `${esc}[7;31mx\n`);
			expect(spans(container)[0]?.className).toBe(
				'tinker-fg-inverse tinker-bg-1 tinker-bg-solid',
			);
		});

		it('does not take colors from typed input, and forgets them on clear', () => {
			const { surface, container } = setup();
			surface.write('input', `${esc}[31mhi\n`);
			surface.write('stdout', 'plain\n');
			expect(spans(container).map((span) => span.className)).toEqual([
				'tinker-input-echo',
				'',
			]);
			surface.clear();
			surface.write('stdout', 'again\n');
			expect(spans(container)[0]?.className).toBe('');
		});

		it('keeps only the newest lines of a huge colored chunk, with the right color after it', () => {
			const { surface, container, lines } = setup(3);
			const chunk = Array.from({ length: 5000 }, (_, i) => `${esc}[32mline ${i}`).join('\n');
			surface.write('stdout', `${chunk}\n`);
			expect(lines().slice(-3)).toEqual(['line 4997', 'line 4998', 'line 4999']);
			expect(container.querySelectorAll('.tinker-line').length).toBeLessThan(10);
			surface.write('stdout', 'tail\n');
			expect(spans(container).at(-1)?.className).toBe('tinker-fg-2');
		});

		it('marks underline, italic, dim and inverse', () => {
			const { surface, container } = setup();
			surface.write('stdout', `${esc}[2;3;4;7mx\n`);
			expect(spans(container)[0]?.className).toBe(
				'tinker-dim tinker-italic tinker-underline tinker-fg-inverse tinker-bg-inverse',
			);
		});
	});

	describe('draft', () => {
		it('scrolls to the end when typing, even after the output was scrolled up', () => {
			const { surface, container } = setup();
			const output = container.querySelector('.tinker-output') as HTMLElement;
			Object.defineProperty(output, 'scrollHeight', { value: 500, configurable: true });
			output.scrollTop = 0;
			surface.setDraft('x');
			expect(output.scrollTop).toBe(500);
		});

		it('keeps the caret in view sideways while typing, moving only the output box', () => {
			const { surface, container } = setup(100, false);
			const output = container.querySelector('.tinker-output') as HTMLElement;
			Object.defineProperty(output, 'clientWidth', { value: 80, configurable: true });
			const rects = vi
				.spyOn(HTMLElement.prototype, 'getBoundingClientRect')
				.mockImplementation(function (this: HTMLElement) {
					return this.classList.contains('tinker-caret')
						? ({ left: 180, right: 190 } as DOMRect)
						: ({ left: 0, right: 100 } as DOMRect);
				});
			const scroll = vi.fn();
			HTMLElement.prototype.scrollIntoView = scroll;
			surface.write('stdout', 'prompt ');
			surface.setDraft('a very long answer');
			rects.mockRestore();
			// The box is 100 wide, but a 20 wide scrollbar leaves 80 to show the caret in.
			expect(output.scrollLeft).toBe(110);
			expect(scroll).not.toHaveBeenCalled();
		});

		it('keeps the caret in view sideways when output arrives during a draft', () => {
			const { surface, container } = setup(100, false);
			const output = container.querySelector('.tinker-output') as HTMLElement;
			Object.defineProperty(output, 'clientWidth', { value: 100, configurable: true });
			surface.write('stdout', 'prompt ');
			surface.setDraft('typed');
			const rects = vi
				.spyOn(HTMLElement.prototype, 'getBoundingClientRect')
				.mockImplementation(function (this: HTMLElement) {
					return this.classList.contains('tinker-caret')
						? ({ left: 240, right: 250 } as DOMRect)
						: ({ left: 0, right: 100 } as DOMRect);
				});
			surface.write('stdout', 'a long line of output\n');
			rects.mockRestore();
			expect(output.scrollLeft).toBe(150);
		});

		it('brings the caret into view when wrapping is turned off during a draft', () => {
			const { surface, container } = setup(100, true);
			const output = container.querySelector('.tinker-output') as HTMLElement;
			Object.defineProperty(output, 'clientWidth', { value: 100, configurable: true });
			surface.write('stdout', 'prompt ');
			surface.setDraft('a very long answer');
			const rects = vi
				.spyOn(HTMLElement.prototype, 'getBoundingClientRect')
				.mockImplementation(function (this: HTMLElement) {
					return this.classList.contains('tinker-caret')
						? ({ left: 240, right: 250 } as DOMRect)
						: ({ left: 0, right: 100 } as DOMRect);
				});
			surface.setWrap(false);
			rects.mockRestore();
			expect(output.scrollLeft).toBe(150);
		});

		it('shows typed text on the open prompt line', () => {
			const { surface, lines } = setup();
			surface.write('stdout', 'name? ');
			surface.setDraft('Mo');
			expect(lines()).toEqual(['name? Mo']);
		});

		it('starts its own line when the last line is complete', () => {
			const { surface, lines } = setup();
			surface.write('stdout', 'one\n');
			surface.setDraft('x');
			expect(lines()).toEqual(['one', 'x']);
		});

		it('stays at the end when more output arrives', () => {
			const { surface, lines } = setup();
			surface.write('stdout', 'a\n');
			surface.setDraft('typed');
			surface.write('stdout', 'b\nc: ');
			expect(lines()).toEqual(['a', 'b', 'c: typed']);
		});

		it('survives a carriage return that rewrites the line', () => {
			const { surface, lines } = setup();
			surface.write('stdout', 'abc');
			surface.setDraft('d');
			surface.write('stdout', '\rxy');
			expect(lines()).toEqual(['xyd']);
		});

		it('goes away when set to null, and when the output is cleared', () => {
			const { surface, lines, container } = setup();
			surface.write('stdout', 'p: ');
			surface.setDraft('d');
			surface.setDraft(null);
			expect(lines()).toEqual(['p: ']);
			surface.setDraft('e');
			surface.clear();
			expect(container.querySelector('.tinker-draft')).toBeNull();
		});

		it('shows a caret with the draft, even when it is empty', () => {
			const { surface, container } = setup();
			surface.setDraft('');
			expect(container.querySelector('.tinker-caret')).not.toBeNull();
		});

		it('is hidden from screen readers, which read the input field', () => {
			const { surface, container } = setup();
			surface.write('stdout', 'p: ');
			surface.setDraft('d');
			expect(container.querySelector('.tinker-draft')?.getAttribute('aria-hidden')).toBe(
				'true',
			);
		});
	});
});

describe('long colored lines', () => {
	it('shows only the start of a huge line and keeps the color for the next line', () => {
		const container = document.createElement('div');
		document.body.append(container);
		const surface = createDomSurface(container, { maxLines: 10, maxLineLength: 50 });
		const esc = String.fromCharCode(27);
		surface.write('stdout', `${'a'.repeat(1000)}${esc}[32m${'b'.repeat(1000)}\nnext\n`);
		const lines = [...container.querySelectorAll('.tinker-line')];
		expect(lines[0]?.textContent?.length).toBeLessThan(60);
		expect(lines[1]?.querySelector('.tinker-fg-2')?.textContent).toBe('next');
	});
});

describe('capping lines', () => {
	const esc = String.fromCharCode(27);
	const make = (maxLineLength: number) => {
		const container = document.createElement('div');
		document.body.append(container);
		return { container, surface: createDomSurface(container, { maxLines: 10, maxLineLength }) };
	};

	it('counts visible characters, not color codes', () => {
		const { container, surface } = make(50);
		surface.write('stdout', `${`${esc}[31mx${esc}[0m`.repeat(40)}\n`);
		const line = container.querySelector('.tinker-line');
		expect(line?.textContent).toBe('x'.repeat(40));
	});

	it('keeps a carriage return update after a code that ends in a symbol', () => {
		const { container, surface } = make(5);
		surface.write('stdout', `${'a'.repeat(50)}${esc}[1@\r100%\n`);
		expect(container.querySelector('.tinker-line')?.textContent).toBe('100%');
	});

	it('shows the update after a carriage return in the color set past the cap', () => {
		const { container, surface } = make(5);
		surface.write('stdout', `${'a'.repeat(50)}${esc}[32m\r100%\n`);
		const colored = container.querySelector('.tinker-line span');
		expect(colored?.textContent).toBe('100%');
		expect(colored?.className).toContain('tinker-fg');
	});

	it('keeps a carriage return update after an unfinished code on a capped line', () => {
		const { container, surface } = make(5);
		surface.write('stdout', `${'a'.repeat(50)}${esc}[12\r100%\n`);
		expect(container.querySelector('.tinker-line')?.textContent).toBe('100%');
	});

	it('keeps a carriage return update after a bare escape character', () => {
		const { container, surface } = make(5);
		surface.write('stdout', `${'a'.repeat(50)}${esc}\r100%\n`);
		expect(container.querySelector('.tinker-line')?.textContent).toBe('100%');
	});

	it('keeps a carriage return update after a long stretch of text', () => {
		const { container, surface } = make(5);
		surface.write('stdout', `${'a'.repeat(5000)}\r100%\n`);
		expect(container.querySelector('.tinker-line')?.textContent).toBe('100%');
	});
});

describe('draft during big output', () => {
	it('keeps the typed text visible after a chunk with many lines', () => {
		const container = document.createElement('div');
		document.body.append(container);
		const surface = createDomSurface(container, { maxLines: 3 });
		surface.setDraft('typed');
		surface.write('stdout', 'x\n'.repeat(50));
		expect(container.querySelector('.tinker-draft')?.textContent).toContain('typed');
	});

	it('shows only the end of a huge draft', () => {
		const container = document.createElement('div');
		document.body.append(container);
		const surface = createDomSurface(container, { maxLines: 10, maxLineLength: 10 });
		surface.setDraft(`${'a'.repeat(1_000_000)}end`);
		const text = container.querySelector('.tinker-draft')?.textContent ?? '';
		expect(text.length).toBeLessThan(20);
		expect(text).toContain('aend');
		expect(text.startsWith('…')).toBe(true);
	});
});
