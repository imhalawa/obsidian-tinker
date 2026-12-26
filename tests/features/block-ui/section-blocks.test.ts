import { describe, expect, it } from 'vitest';
import { blocksInSection, codeInSection } from '../../../src/features/block-ui';
import { defaultLanguages } from '../../../src/features/language-map';

const languages = defaultLanguages('linux');
const note = ['# T', '', '```python', 'print(1)', '```', '', '```text', 'x', '```', ''].join('\n');
const section = (start: number, end: number) => ({
	lineStart: start,
	lineEnd: end,
	text: note
		.split('\n')
		.slice(start, end + 1)
		.join('\n'),
});

describe('blocksInSection', () => {
	it('numbers a block among all blocks of the note', () => {
		const blocks = blocksInSection(note, section(2, 4), languages);
		expect(blocks).toEqual([
			{ fenceCount: 1, index: 0, position: 0, language: 'python', code: 'print(1)' },
		]);
	});

	it('skips blocks of languages that are not in the map', () => {
		expect(blocksInSection(note, section(6, 8), languages)).toEqual([]);
	});

	it('numbers a later block by its place in the note', () => {
		const second = ['```python', 'a', '```', '', '```python', 'b', '```'].join('\n');
		const lines = second.split('\n');
		const blocks = blocksInSection(
			second,
			{ lineStart: 4, lineEnd: 6, text: lines.slice(4).join('\n') },
			languages,
		);
		expect(blocks).toMatchObject([{ index: 1, code: 'b' }]);
	});

	it('finds every block of a section that holds several', () => {
		const text = ['> ```python', '> a', '> ```', '> ```go', '> b', '> ```'].join('\n');
		const blocks = blocksInSection(text, { lineStart: 0, lineEnd: 5, text }, languages);
		expect(blocks.map(({ index, position }) => [index, position])).toEqual([
			[0, 0],
			[1, 1],
		]);
	});

	it('gives nothing when the note changed since the section was drawn', () => {
		const stale = { ...section(2, 4), text: '```python\nprint(2)\n```' };
		expect(blocksInSection(note, stale, languages)).toEqual([]);
	});

	it('accepts a note with Windows line endings', () => {
		const windows = note.replaceAll('\n', '\r\n');
		expect(blocksInSection(windows, section(2, 4), languages)).toHaveLength(1);
	});
});

describe('codeInSection', () => {
	const part = (text: string) => ({ text, lineStart: 0, lineEnd: text.split('\n').length - 1 });

	it('reads the current code of a block of the section', () => {
		expect(codeInSection(part('```python\nnew\n```'), 0, 'python')).toBe('new');
		expect(codeInSection(part('```python\nnew\n```'), 1, 'python')).toBeUndefined();
	});

	it('gives nothing when the block at that place is another language now', () => {
		expect(codeInSection(part('```go\nx\n```'), 0, 'python')).toBeUndefined();
	});

	it('keeps section text that ends with a newline whole', () => {
		const text = part('```python\nnew\n```\n');
		expect(codeInSection({ ...text, lineEnd: 2 }, 0, 'python')).toBe('new');
	});

	it('keeps section text that ends with two CRLFs or a blank line whole', () => {
		const crlf = { text: '```python\r\nnew\r\n```\r\n\r\n', lineStart: 0, lineEnd: 2 };
		expect(codeInSection(crlf, 0, 'python')).toBe('new');
		const blank = { text: '```python\nnew\n```\n  \n', lineStart: 0, lineEnd: 2 };
		expect(codeInSection(blank, 0, 'python')).toBe('new');
	});

	it('matches the language of a fence without regard to case', () => {
		expect(codeInSection(part('```Python\nnew\n```'), 0, 'Python')).toBe('new');
	});

	it('cuts a section down when the text holds the whole note', () => {
		const whole = { text: note, lineStart: 6, lineEnd: 8 };
		expect(codeInSection(whole, 0, 'text')).toBe('x');
	});

	it('does not return a later section fence when the text holds the whole note', () => {
		const first = { text: note, lineStart: 0, lineEnd: 1 };
		expect(codeInSection(first, 0, 'python')).toBeUndefined();
	});
});

describe('blocksInSection with a whole note as the section text', () => {
	it('finds the block when text holds the whole note', () => {
		const whole = { text: note, lineStart: 2, lineEnd: 4 };
		expect(blocksInSection(note, whole, languages)).toHaveLength(1);
	});
});

describe('an unclosed fence in the note', () => {
	const part = (text: string, lineStart: number) => ({
		text,
		lineStart,
		lineEnd: lineStart + text.split('\n').length - 1,
	});

	it('keeps the position of a block below a fence that its quote left unclosed', () => {
		const quoted = ['> ```js', '> a', '', '```python', 'print(1)', '```'].join('\n');
		const section = part('```python\nprint(1)\n```', 3);
		expect(blocksInSection(quoted, section, languages)).toEqual([
			{ fenceCount: 1, index: 0, position: 0, language: 'python', code: 'print(1)' },
		]);
		expect(codeInSection(section, 0, 'python')).toBe('print(1)');
	});

	it('keeps the block above an unclosed fence at the end of the note', () => {
		const ending = ['```python', 'print(1)', '```', '', '```js', 'a'].join('\n');
		expect(blocksInSection(ending, part('```python\nprint(1)\n```', 0), languages)).toEqual([
			{ fenceCount: 1, index: 0, position: 0, language: 'python', code: 'print(1)' },
		]);
		expect(blocksInSection(ending, part('```js\na', 4), languages)).toEqual([]);
	});

	it('keeps the list around a fence when only its section is given', () => {
		const text = ['- item', '', '    ```python', '    print(1)', '    ```'].join('\n');
		const lines = text.split('\n');
		const found = blocksInSection(
			text,
			{ lineStart: 2, lineEnd: 4, text: lines.slice(2).join('\n') },
			languages,
		);
		expect(found).toHaveLength(1);
		const current = { lineStart: 2, lineEnd: 4, text: lines.slice(2).join('\n') };
		expect(codeInSection(current, 0, 'python', lines.slice(0, 2).join('\n'))).toBe('print(1)');
	});
});

describe('a whole note that ends in blank lines', () => {
	const padded = `${note}\n\n  \n`;
	it('still finds the block of the section', () => {
		const whole = { text: padded, lineStart: 2, lineEnd: 4 };
		expect(blocksInSection(padded, whole, languages)).toHaveLength(1);
		expect(codeInSection(whole, 0, 'python')).toBe('print(1)');
	});

	it('finds the block of a section that is the whole note', () => {
		const only = '```python\nprint(1)\n```\n\n';
		const whole = { text: only, lineStart: 0, lineEnd: 2 };
		expect(blocksInSection(only, whole, languages)).toHaveLength(1);
		expect(codeInSection(whole, 0, 'python')).toBe('print(1)');
	});
});

describe('a note whose lines end in a lone carriage return', () => {
	const cr = ['# T', '```python', 'print(1)', '```', 'after'].join('\r');

	it('finds the block of its section', () => {
		const whole = { text: cr, lineStart: 1, lineEnd: 3 };
		expect(blocksInSection(cr, whole, languages)).toEqual([
			{ fenceCount: 1, index: 0, position: 0, language: 'python', code: 'print(1)' },
		]);
	});
});
