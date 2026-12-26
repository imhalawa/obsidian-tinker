import { describe, expect, it } from 'vitest';
import { buildVirtualFile } from '../../../src/features/lsp';

describe('buildVirtualFile', () => {
	it.each([
		['no earlier blocks', [], 'int a;', 'int a;', 0],
		['one earlier block', ['int a;'], 'a++;', 'int a;\na++;', 1],
		['an earlier block of two lines', ['x\ny'], 'z', 'x\ny\nz', 2],
		['two earlier blocks', ['a', 'b'], 'c', 'a\nb\nc', 2],
		['an earlier block that is empty', [''], 'c', '\nc', 1],
		['an earlier block ending in a blank line', ['a\n'], 'c', 'a\n\nc', 2],
		['Windows line endings', ['a\r\nb'], 'c\r\nd', 'a\r\nb\nc\r\nd', 2],
	])('joins the blocks for %s', (_name, earlierBlocks, body, text, lineOffset) => {
		expect(buildVirtualFile(earlierBlocks, { body })).toEqual({ text, lineOffset });
	});

	it('ignores the list indent of the block', () => {
		expect(buildVirtualFile(['a'], { body: 'b' })).toEqual({
			text: 'a\nb',
			lineOffset: 1,
		});
	});
});
