import { describe, expect, it } from 'vitest';
import { codeLineNumbers } from '../../../src/features/block-ui/code-lines';
import { defaultLanguages } from '../../../src/features/language-map';

const languages = defaultLanguages('linux');

describe('codeLineNumbers', () => {
	it('numbers the lines between the fences, starting at 1', () => {
		const note = 'intro\n```python\na = 1\nb = 2\n```\nend';
		expect(codeLineNumbers(note, languages)).toEqual([
			{ line: 3, number: 1 },
			{ line: 4, number: 2 },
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
			{ line: 2, number: 1 },
			{ line: 3, number: 2 },
			{ line: 4, number: 3 },
		]);
	});

	it('gives nothing for a note without blocks', () => {
		expect(codeLineNumbers('just text', languages)).toEqual([]);
	});

	it('counts the lines of a block that sits in a list', () => {
		const note = '- item\n  ```python\n  a\n  b\n  ```';
		expect(codeLineNumbers(note, languages)).toEqual([
			{ line: 3, number: 1 },
			{ line: 4, number: 2 },
		]);
	});
});
