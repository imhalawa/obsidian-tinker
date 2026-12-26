import { describe, expect, it } from 'vitest';
import { openParentheses } from '../../../src/features/editor-help/open-parentheses';

/** The parentheses that are open at the `|`, as the offsets where they stand. */
const at = (marked: string) => openParentheses(marked.replace('|', ''), marked.indexOf('|'));

describe('openParentheses', () => {
	it.each<[string, number[]]>([
		['f(|)', [1]],
		['f(a, g(|', [1, 6]],
		['f(g(), |', [1]],
		['f(a[|', [1]],
		['int a = 1;|', []],
		['f(x);|', []],
		['f(x -> { |', []],
		['f(x -> { g(|', [10]],
		['"f(" + |', []],
		["g('(', |", [1]],
		['// f(\n|', []],
		['/* f( */ g(|', [10]],
		['"""\n f( """ + g(|', [15]],
		['f("\\"(", |', [1]],
		['f("unclosed |', [1]],
		['|f(', []],
	])('finds those of %j', (marked, expected) => {
		expect(at(marked)).toEqual(expected);
	});
});
