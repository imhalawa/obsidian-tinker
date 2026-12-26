import { describe, expect, it } from 'vitest';
import { codeBlocks, textForBlock } from '../../../src/features/editor-help/block-text';

const note = [
	'Prose',
	'```java',
	'int a = 1;',
	'int b = 2;',
	'```',
	'```python',
	'x = 1',
	'```',
	'- item',
	'  ```Java',
	'  int c = a;',
	'  ```',
].join('\n');

describe('codeBlocks', () => {
	it('finds the blocks of one language, with where their lines stand in the note', () => {
		expect(codeBlocks(note, 'java')).toEqual([
			{
				openLine: 1,
				closeLine: 4,
				body: 'int a = 1;\nint b = 2;',
				prefixes: [
					{ removed: 0, padding: 0 },
					{ removed: 0, padding: 0 },
				],
			},
			{
				openLine: 9,
				closeLine: 11,
				body: 'int c = a;',
				prefixes: [{ removed: 2, padding: 0 }],
			},
		]);
	});
});

describe('textForBlock', () => {
	it('joins the blocks up to this one and says where each starts', () => {
		expect(textForBlock(codeBlocks(note, 'java'), 1)).toEqual({
			text: 'int a = 1;\nint b = 2;\nint c = a;',
			startLines: [0, 2],
		});
	});

	it('leaves out later blocks', () => {
		expect(textForBlock(codeBlocks(note, 'java'), 0)).toEqual({
			text: 'int a = 1;\nint b = 2;',
			startLines: [0],
		});
	});
});
