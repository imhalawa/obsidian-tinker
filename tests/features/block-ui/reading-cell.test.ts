// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { createReadingCode } from '../../../src/features/block-ui/reading-cell';

const make = (overrides: Partial<Parameters<typeof createReadingCode>[1]> = {}) =>
	createReadingCode(document, {
		code: 'a = 1\n\nprint(a)',
		language: 'python',
		label: 'block 1, python',
		highlighter: null,
		numbers: true,
		wrap: true,
		setTooltip: () => undefined,
		...overrides,
	});

const rowTexts = (element: HTMLElement) =>
	[...element.querySelectorAll('.tinker-row')].map((row) => row.textContent);

describe('createReadingCode', () => {
	it('draws one row per line of code and no number as text', () => {
		expect(rowTexts(make().element)).toEqual(['a = 1', '', 'print(a)']);
	});

	it('keeps the height of an empty line', () => {
		const rows = make().element.querySelectorAll('.tinker-row');
		expect(rows[1]?.querySelector('br')).not.toBeNull();
	});

	it.each([
		[true, true],
		[false, false],
	])('numbers are on when the setting is %s', (numbers, expected) => {
		expect(make({ numbers }).element.classList.contains('tinker-numbered')).toBe(expected);
	});

	it('names the code for a screen reader and puts it before the copy button', () => {
		const { element } = make();
		expect(element.getAttribute('aria-label')).toBe('Code of block 1, python');
		expect([...element.children].map((child) => child.className)).toEqual([
			'tinker-code-body',
			'tinker-copy',
		]);
	});

	it('lets the keyboard scroll long lines', () => {
		const body = make().element.querySelector('.tinker-code-body');
		expect(body?.getAttribute('tabindex')).toBe('0');
	});

	it('does not throw when the clipboard is not there', async () => {
		const { element } = make();
		const copy = element.querySelector('.tinker-copy') as HTMLElement;
		Object.defineProperty(window.navigator, 'clipboard', {
			value: undefined,
			configurable: true,
		});
		expect(() => copy.click()).not.toThrow();
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(copy.getAttribute('aria-label')).toBe('Could not copy');
	});

	it('follows the line number setting', () => {
		const cell = make({ numbers: true });
		cell.setNumbers(false);
		expect(cell.element.classList.contains('tinker-numbered')).toBe(false);
		cell.setNumbers(true);
		expect(cell.element.classList.contains('tinker-numbered')).toBe(true);
	});

	it('follows the wrap setting', () => {
		const cell = make({ wrap: true });
		cell.setWrap(false);
		expect(cell.element.classList.contains('tinker-nowrap')).toBe(true);
		cell.setWrap(true);
		expect(cell.element.classList.contains('tinker-nowrap')).toBe(false);
	});

	it('copies the code itself, without numbers, and says so', async () => {
		const written: string[] = [];
		Object.defineProperty(window.navigator, 'clipboard', {
			configurable: true,
			value: { writeText: (text: string) => (written.push(text), Promise.resolve()) },
		});
		const button = make().element.querySelector<HTMLButtonElement>('.tinker-copy');
		button?.click();
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(written).toEqual(['a = 1\n\nprint(a)']);
		expect(button?.getAttribute('aria-label')).toBe('Copied');
	});

	it('says when the copy failed', async () => {
		Object.defineProperty(window.navigator, 'clipboard', {
			configurable: true,
			value: { writeText: () => Promise.reject(new Error('denied')) },
		});
		const button = make().element.querySelector<HTMLButtonElement>('.tinker-copy');
		button?.click();
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(button?.getAttribute('aria-label')).toBe('Could not copy');
	});

	it('colours the pieces the highlighter finds', () => {
		const { element } = make({
			code: 'def f',
			highlighter: { tokenize: () => [{ types: ['keyword'], content: ['def'] }, ' f'] },
		});
		expect(element.querySelector('.tinker-tok-keyword')?.textContent).toBe('def');
	});
});
