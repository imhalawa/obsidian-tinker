import { describe, expect, it } from 'vitest';
import { barPositions } from '../../../src/features/block-ui';
import { defaultLanguages } from '../../../src/features/language-map';

const languages = defaultLanguages('linux');

describe('barPositions', () => {
	it('puts a bar after the closing fence of each runnable block', () => {
		const note = ['# t', '```java', 'x', '```', '```go', 'y', '```'].join('\n');
		expect(barPositions(note, languages)).toEqual([
			{ index: 0, language: 'java', afterOffset: note.indexOf('```\n```go') + 3 },
			{ index: 1, language: 'go', afterOffset: note.length },
		]);
	});

	it('skips blocks whose language is not in the map, but still counts them', () => {
		const note = ['```text', 'x', '```', '```python', 'y', '```'].join('\n');
		expect(barPositions(note, languages).map((bar) => [bar.index, bar.language])).toEqual([
			[1, 'python'],
		]);
	});

	it('returns nothing when there are no runnable blocks', () => {
		expect(barPositions('plain', languages)).toEqual([]);
	});

	it('returns nothing when the language map is empty', () => {
		expect(barPositions('```java\nx\n```', [])).toEqual([]);
	});

	it('handles windows line endings', () => {
		const note = '```java\r\nx\r\n```\r\nafter';
		expect(barPositions(note, languages)[0]?.afterOffset).toBe(
			note.indexOf('```\r\nafter') + 3,
		);
	});

	it('handles a note whose lines end in a lone carriage return', () => {
		const note = 'a\r```python\rx\r```\rafter';
		expect(barPositions(note, languages)).toEqual([
			{ index: 0, language: 'python', afterOffset: note.indexOf('```\rafter') + 3 },
		]);
	});
});
