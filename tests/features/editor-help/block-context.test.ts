import { describe, expect, it } from 'vitest';
import { blockContext } from '../../../src/features/editor-help';
import { defaultLanguages } from '../../../src/features/language-map';

const languages = defaultLanguages('linux');

describe('blockContext', () => {
	const note = ['intro', '```python', 'x = 1', 'pri', '```', 'outro'].join('\n');
	const lineStart = (line: number) => note.split('\n').slice(0, line).join('\n').length + 1;

	it('finds the block, the offset in it and where the word starts', () => {
		const offset = lineStart(3) + 3;
		expect(blockContext(note, offset, languages)).toEqual({
			language: 'python',
			blockText: 'x = 1\npri',
			offsetInBlock: 9,
			earlierBlocks: [],
			wordFrom: lineStart(3),
			wordTo: lineStart(3) + 3,
		});
	});

	it('ends the word after the cursor when the cursor is inside it', () => {
		const text = '```python\ntotal\n```';
		const offset = text.indexOf('total') + 2;
		expect(blockContext(text, offset, languages)).toMatchObject({
			wordFrom: offset - 2,
			wordTo: offset + 3,
		});
	});

	it.each([
		['intro text', 3],
		['the opening fence line', lineStart(1) + 4],
		['the closing fence line', lineStart(4) + 1],
		['text after the block', lineStart(5) + 2],
	])('gives null on %s', (_name, offset) => {
		expect(blockContext(note, offset, languages)).toBeNull();
	});

	it('gives null in a block of a language without a command', () => {
		const text = '```ruby\nputs\n```';
		expect(blockContext(text, 12, languages)).toBeNull();
	});

	it('gives null in a block with no language', () => {
		expect(blockContext('```\nabc\n```', 6, languages)).toBeNull();
	});

	it('gives null in an unclosed block', () => {
		expect(blockContext('```python\nabc', 12, languages)).toBeNull();
	});

	it('matches the language case-insensitively and reports its key', () => {
		expect(blockContext('```Python\nabc\n```', 13, languages)?.language).toBe('python');
	});

	it('collects earlier blocks of the same language only', () => {
		const text = [
			'```python',
			'a = 1',
			'```',
			'```go',
			'b := 2',
			'```',
			'```python',
			'c',
			'```',
		].join('\n');
		const offset = text.lastIndexOf('c') + 1;
		expect(blockContext(text, offset, languages)?.earlierBlocks).toEqual(['a = 1']);
	});

	it('removes a list indent from the block text and the offset', () => {
		const text = ['- ```python', '  ab', '  ```'].join('\n');
		const offset = text.indexOf('ab') + 2;
		expect(blockContext(text, offset, languages)).toMatchObject({
			blockText: 'ab',
			offsetInBlock: 2,
			wordFrom: text.indexOf('ab'),
		});
	});

	it('gives nothing when the cursor is inside the removed list indent', () => {
		const text = ['- ```python', '  ab', '  ```'].join('\n');
		expect(blockContext(text, text.indexOf('ab') - 1, languages)).toBeNull();
	});

	it('gives nothing when the cursor is inside the quote marker', () => {
		const text = ['> ```python', '> ab', '> ```'].join('\n');
		expect(blockContext(text, text.indexOf('> ab') + 1, languages)).toBeNull();
	});

	it('still completes with the cursor at the start of the code after a quote marker', () => {
		const text = ['> ```python', '> ab', '> ```'].join('\n');
		expect(blockContext(text, text.indexOf('ab'), languages)).toMatchObject({
			offsetInBlock: 0,
			wordFrom: text.indexOf('ab'),
		});
	});

	// The indent of the fence takes two columns of the tab, and the parser writes the other two as spaces.
	const tabNote = ['- item', '  ```python', '\tcou', '  ```'].join('\n');
	const tab = tabNote.indexOf('\t');

	it('gives nothing before a tab that is partly list indent', () => {
		expect(blockContext(tabNote, tab, languages)).toBeNull();
	});

	it.each([
		['right after the tab', tab + 1, 2, tab + 1, tab + 1 + 3],
		['inside the word', tab + 2, 3, tab + 1, tab + 4],
		['at the end of the word', tab + 4, 5, tab + 1, tab + 4],
	])(
		'maps a cursor %s when the tab is partly list indent',
		(_name, cursor, offsetInBlock, wordFrom, wordTo) => {
			expect(blockContext(tabNote, cursor, languages)).toMatchObject({
				blockText: '  cou',
				offsetInBlock,
				wordFrom,
				wordTo,
			});
		},
	);

	it('gives nothing before a tab of which one space is left', () => {
		const text = ['1. item', '   ```python', '\tcou', '   ```'].join('\n');
		expect(blockContext(text, text.indexOf('\t'), languages)).toBeNull();
		expect(blockContext(text, text.indexOf('cou'), languages)).toMatchObject({
			blockText: ' cou',
			offsetInBlock: 1,
		});
	});

	it('works on an empty body line', () => {
		const text = '```python\n\n```';
		expect(blockContext(text, 10, languages)).toMatchObject({
			blockText: '',
			offsetInBlock: 0,
		});
	});
});
