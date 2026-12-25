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
		expect(blocks).toEqual([{ index: 0, position: 0, language: 'python', code: 'print(1)' }]);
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
	it('reads the current code of a block of the section', () => {
		expect(codeInSection('```python\nnew\n```', 0)).toBe('new');
		expect(codeInSection('```python\nnew\n```', 1)).toBeUndefined();
	});
});
