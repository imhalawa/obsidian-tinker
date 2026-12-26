import { describe, expect, it } from 'vitest';
import { parseCompletions } from '../../../../src/features/lsp';

const at = (line: number, character: number) => ({ line, character });
const range = { start: at(1, 0), end: at(1, 0) };

describe('parseCompletions', () => {
	it('reads an item with its detail, kind, text and extra edits', () => {
		const item = {
			label: 'ArrayList',
			kind: 7,
			detail: 'java.util',
			insertText: 'ArrayList',
			additionalTextEdits: [{ range, newText: 'import java.util.ArrayList;\n' }],
		};

		expect(parseCompletions({ isIncomplete: true, items: [item] })).toEqual([item]);
	});

	it('gives only a label and no edits when that is all there is', () => {
		expect(parseCompletions([{ label: 'add' }])).toEqual([
			{ label: 'add', additionalTextEdits: [] },
		]);
	});

	it('lists items in the order of their sort text', () => {
		const items = [
			{ label: 'b', sortText: '0001' },
			{ label: 'a', sortText: '0002' },
			{ label: 'c', sortText: '0000' },
		];

		expect(parseCompletions(items).map((item) => item.label)).toEqual(['c', 'b', 'a']);
	});

	it.each([
		['nothing', null],
		['a text', 'items'],
		['a list without items', { isIncomplete: true }],
	])('reads %s as no items', (_name, result) => {
		expect(parseCompletions(result)).toEqual([]);
	});

	it('leaves out what has no label, and edits and fields it cannot read', () => {
		const items = [
			null,
			{ detail: 'no label' },
			{
				label: 'x',
				kind: 'seven',
				detail: 5,
				insertText: {},
				additionalTextEdits: [null, { newText: 'a' }, { range, newText: 1 }],
			},
		];

		expect(parseCompletions(items)).toEqual([{ label: 'x', additionalTextEdits: [] }]);
	});
});
