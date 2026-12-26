import { describe, expect, it } from 'vitest';
import { parseHover } from '../../../../src/features/lsp';

const markdown = (value: string) => ({ contents: { kind: 'markdown', value } });

describe('parseHover', () => {
	it.each<[string, unknown, { signature: string; text: string }]>([
		[
			'a fenced signature and the text after it',
			markdown('```java\nint twice(int n)\n```\n\nDoubles.\n\n```\nstays\n```'),
			{ signature: 'int twice(int n)', text: 'Doubles.\n\n```\nstays\n```' },
		],
		['a signature alone', markdown('```java\nint a\n```'), { signature: 'int a', text: '' }],
		['text without a fence', markdown('Doubles.'), { signature: '', text: 'Doubles.' }],
		['a plain string', { contents: 'Doubles.' }, { signature: '', text: 'Doubles.' }],
	])('reads %s', (_, result, expected) => {
		expect(parseHover(result)).toEqual(expected);
	});

	it.each<unknown>([null, {}, { contents: {} }, { contents: { value: 1 } }, markdown('  ')])(
		'gives nothing for %j',
		(result) => {
			expect(parseHover(result)).toBeNull();
		},
	);
});
