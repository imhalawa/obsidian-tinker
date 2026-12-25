import { describe, expect, it } from 'vitest';
import { findDisableComments } from '../../lint/disable-comments.ts';

describe('findDisableComments', () => {
	it.each([
		['a line directive', '// eslint-disable-next-line no-console', 1],
		['a block directive', '/* eslint-disable */', 1],
		['an inline directive', 'foo(); // eslint-disable-line', 1],
		['a ts-ignore comment', '// @ts-ignore', 1],
		['a ts-expect-error comment', '// @ts-expect-error reason', 1],
		['a ts-nocheck comment', '// @ts-nocheck', 1],
		['two on separate lines', 'a();\n// eslint-disable\nb(); // @ts-ignore', 2],
	])('finds %s', (_name, text, count) => {
		expect(findDisableComments(text)).toHaveLength(count);
	});

	it('reports the line number', () => {
		expect(findDisableComments('a;\nb;\n// eslint-disable-next-line x')).toEqual([
			{ line: 3, text: '// eslint-disable-next-line x' },
		]);
	});

	it.each([
		['plain code', 'const a = 1;'],
		['a word that only contains the name', 'const eslintDisabled = true;'],
		['a normal comment', '// enable the thing'],
	])('ignores %s', (_name, text) => {
		expect(findDisableComments(text)).toEqual([]);
	});
});
