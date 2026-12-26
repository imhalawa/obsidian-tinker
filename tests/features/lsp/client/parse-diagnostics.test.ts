import { describe, expect, it } from 'vitest';
import { parsePublishedDiagnostics } from '../../../../src/features/lsp';

const range = { start: { line: 1, character: 2 }, end: { line: 1, character: 5 } };

describe('parsePublishedDiagnostics', () => {
	it('reads the document, its version and each error', () => {
		const params = {
			uri: 'file:///a.java',
			version: 3,
			diagnostics: [{ range, message: 'cannot find symbol', severity: 1 }],
		};
		expect(parsePublishedDiagnostics(params)).toEqual({
			uri: 'file:///a.java',
			version: 3,
			diagnostics: [{ range, message: 'cannot find symbol' }],
		});
	});

	it('leaves out an entry without a usable range or message', () => {
		const params = {
			uri: 'file:///a.java',
			diagnostics: [
				null,
				{ message: 'no range' },
				{ range },
				{ range: { start: { line: -1, character: 0 }, end: range.end }, message: 'bad' },
				{ range: { start: { line: 1.5, character: 0 }, end: range.end }, message: 'bad' },
				{ range, message: 'kept' },
			],
		};
		expect(parsePublishedDiagnostics(params)?.diagnostics).toEqual([
			{ range, message: 'kept' },
		]);
	});

	it.each([null, 'text', {}, { uri: 1, diagnostics: [] }, { uri: 'file:///a.java' }])(
		'gives nothing for %j',
		(params) => {
			expect(parsePublishedDiagnostics(params)).toBeNull();
		},
	);
});
