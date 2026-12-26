import { Text } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import { codeBlocks } from '../../../src/features/editor-help/block-text';
import { errorOffsets } from '../../../src/features/editor-help/error-offsets';

const note = '- item\n  ```java\n  int a = 1;\n  int b = x;\n  ```';
const doc = Text.of(note.split('\n'));
const [block] = codeBlocks(note, 'java');

function offsets(line: number, from: number, to: number, lineOffset = 0) {
	if (!block) throw new Error('no block');
	const range = { start: { line, character: from }, end: { line, character: to } };
	return errorOffsets(doc, block, lineOffset, [{ range, message: 'wrong' }]);
}

const textAt = (found: { from: number; to: number }[]) =>
	found.map((one) => doc.sliceString(one.from, one.to));

describe('errorOffsets', () => {
	it('places an error of the block in the note, past the list indent', () => {
		expect(textAt(offsets(1, 8, 9))).toEqual(['x']);
	});

	it('counts the lines of the earlier blocks', () => {
		expect(textAt(offsets(6, 8, 9, 5))).toEqual(['x']);
	});

	it('leaves out an error of an earlier block', () => {
		expect(offsets(0, 4, 5, 5)).toEqual([]);
	});

	it('marks the character before an empty range', () => {
		expect(textAt(offsets(0, 10, 10))).toEqual([';']);
	});

	it('marks the first character when an empty range starts the line', () => {
		const flat = '```java\nx\n```';
		const [only] = codeBlocks(flat, 'java');
		const start = { line: 0, character: 0 };
		const found = errorOffsets(
			Text.of(flat.split('\n')),
			only ?? { openLine: 0, closeLine: 0, body: '', prefixes: [] },
			0,
			[{ range: { start, end: start }, message: 'wrong' }],
		);
		expect(found).toEqual([{ from: 8, to: 9, message: 'wrong' }]);
	});
});
