import { describe, expect, it } from 'vitest';
import { parseSignatureHelp } from '../../../../src/features/lsp';

const one = { label: 'int abs(int a)', parameters: [{ label: [8, 13] }] };
const two = {
	label: 'int max(int a, int b)',
	parameters: [{ label: [8, 13] }, { label: [15, 20] }],
	documentation: 'The greater.',
};

describe('parseSignatureHelp', () => {
	it('reads the active signature, its parameter and which one of how many it is', () => {
		const result = { signatures: [one, two], activeSignature: 1, activeParameter: 1 };

		expect(parseSignatureHelp(result)).toEqual({
			label: 'int max(int a, int b)',
			parameter: [15, 20],
			documentation: 'The greater.',
			number: 2,
			count: 2,
		});
	});

	it('takes the first signature and parameter when none are named', () => {
		expect(parseSignatureHelp({ signatures: [one] })).toEqual({
			label: 'int abs(int a)',
			parameter: [8, 13],
			documentation: '',
			number: 1,
			count: 1,
		});
	});

	it('takes documentation given as markup, and a parameter given by its text', () => {
		const signature = {
			label: 'void f(int a)',
			parameters: [{ label: 'int a' }],
			documentation: { kind: 'plaintext', value: 'F.' },
		};

		expect(parseSignatureHelp({ signatures: [signature] })).toMatchObject({
			parameter: [7, 12],
			documentation: 'F.',
		});
	});

	it.each<[string, unknown]>([
		['is past the last one', { signatures: [one], activeParameter: 1 }],
		[
			'stands outside the label',
			{ signatures: [{ ...one, parameters: [{ label: [8, 99] }] }] },
		],
		['is not in the label', { signatures: [{ ...one, parameters: [{ label: 'long b' }] }] }],
	])('marks no parameter when it %s', (_, result) => {
		expect(parseSignatureHelp(result)?.parameter).toBeNull();
	});

	it.each<unknown>([null, {}, { signatures: [] }, { signatures: [{ label: 2 }] }])(
		'gives nothing for %j',
		(result) => {
			expect(parseSignatureHelp(result)).toBeNull();
		},
	);
});
