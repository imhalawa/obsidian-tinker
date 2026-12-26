import { describe, expect, it } from 'vitest';
import { codeLineNumbers } from '../../../src/features/block-ui/code-lines';
import { defaultLanguages } from '../../../src/features/language-map';

const languages = defaultLanguages('linux');

describe('codeLineNumbers', () => {
	it('counts the list or quote prefix a line keeps in the editor', () => {
		const note = '- item\n\n  ```python\n  ab\n  abcd\n  ```\n';
		expect(codeLineNumbers(note, languages).map((entry) => entry.width)).toEqual([6, 6]);
	});

	it('measures a block of many lines', () => {
		const note = '```python\n' + 'x\n'.repeat(200_000) + '```\n';
		expect(codeLineNumbers(note, languages)[0]?.width).toBe(1);
	});

	it('measures the longest line without counting line ends', () => {
		const crlf = 'x\r\n```python\r\nab\r\nabcd\r\n```\r\n';
		expect(codeLineNumbers(crlf, languages).map((entry) => entry.width)).toEqual([4, 4]);
		const lone = 'x\r```python\rab\rabcd\r```\r';
		expect(codeLineNumbers(lone, languages).map((entry) => entry.width)).toEqual([4, 4]);
	});

	it('numbers the lines between the fences, starting at 1', () => {
		const note = 'intro\n```python\na = 1\nb = 2\n```\nend';
		expect(codeLineNumbers(note, languages)).toEqual([
			{ line: 3, number: 1, width: 5 },
			{ line: 4, number: 2, width: 5 },
		]);
	});

	it('restarts the numbers in every block', () => {
		const note = '```java\nx\n```\n```python\ny\nz\n```';
		expect(codeLineNumbers(note, languages).map((item) => item.number)).toEqual([1, 1, 2]);
	});

	it('skips blocks that cannot run', () => {
		expect(codeLineNumbers('```text\nhello\n```', languages)).toEqual([]);
	});

	it('numbers an empty line inside the block', () => {
		const note = '```go\na\n\nb\n```';
		expect(codeLineNumbers(note, languages)).toEqual([
			{ line: 2, number: 1, width: 1 },
			{ line: 3, number: 2, width: 1 },
			{ line: 4, number: 3, width: 1 },
		]);
	});

	it('gives nothing for a note without blocks', () => {
		expect(codeLineNumbers('just text', languages)).toEqual([]);
	});

	it('counts the lines of a block that sits in a list', () => {
		const note = '- item\n  ```python\n  a\n  b\n  ```';
		expect(codeLineNumbers(note, languages)).toEqual([
			{ line: 3, number: 1, width: 3 },
			{ line: 4, number: 2, width: 3 },
		]);
	});

	it('gives every line of a block the width of its longest line, tabs counted as 4', () => {
		const note = '```go\na\n\tbbbb\n```\n```go\nc\n```';
		expect(codeLineNumbers(note, languages).map((item) => item.width)).toEqual([8, 8, 1]);
	});
});
