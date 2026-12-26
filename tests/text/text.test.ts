import { describe, expect, it } from 'vitest';
import {
	breaksFence,
	firstWord,
	isFileExtension,
	isWhitespace,
	normalizeNewlines,
	orderedListNumber,
	parseLanguageSettingKey,
	parseOpeningFenceLine,
	skipEscapeRest,
	splitUnfinishedEscape,
	stripAnsi,
	withoutTrailingCarriageReturn,
} from '../../src/text';

describe('text helpers', () => {
	it('normalizes Windows line breaks', () => {
		expect(normalizeNewlines('a\r\nb\rc')).toBe('a\nb\rc');
	});
	it('drops one trailing carriage return', () => {
		expect(withoutTrailingCarriageReturn('a\r')).toBe('a');
		expect(withoutTrailingCarriageReturn('a')).toBe('a');
	});
	it('finds white space and the first word', () => {
		expect(isWhitespace(' ')).toBe(true);
		expect(isWhitespace('a')).toBe(false);
		expect(firstWord('java  title')).toBe('java');
		expect(firstWord('')).toBe('');
		expect(firstWord('  java')).toBe('java');
	});
	it.each([
		['the rest with its final character', '11m text', ' text', true],
		['a rest that has no end yet', '111', '', false],
		['a text that is not part of a code', '\nabc', '\nabc', true],
	])('skips %s', (_name, text, rest, finished) => {
		expect(skipEscapeRest(text)).toEqual({ rest, finished });
	});
	it('strips color codes', () => {
		expect(stripAnsi('\u001b[31mred\u001b[0m')).toBe('red');
	});
	it('parses an opening fence and rejects other lines', () => {
		expect(parseOpeningFenceLine('  ```java x')).toEqual({
			prefix: '  ',
			marker: '```',
			rest: 'java x',
		});
		expect(parseOpeningFenceLine('text')).toBeNull();
	});
	it('spots names that would break a fence', () => {
		expect(breaksFence('a b')).toBe(true);
		expect(breaksFence('java')).toBe(false);
	});
	it('checks file extensions', () => {
		expect(isFileExtension('java')).toBe(true);
		expect(isFileExtension('.java')).toBe(false);
		expect(isFileExtension('')).toBe(false);
	});
	it('parses language setting keys', () => {
		expect(parseLanguageSettingKey('languages.2.command')).toEqual({
			position: 2,
			field: 'command',
		});
		expect(parseLanguageSettingKey('other')).toBeNull();
	});

	it.each([
		['plain text', 'abc', 'abc', ''],
		['a finished code', 'a\u001b[31m', 'a\u001b[31m', ''],
		['a bare escape at the end', 'a\u001b', 'a', '\u001b'],
		['a half code at the end', 'a\u001b[3', 'a', '\u001b[3'],
	])('splits the unfinished escape of %s', (_name, text, complete, unfinished) => {
		expect(splitUnfinishedEscape(text)).toEqual({ complete, unfinished });
	});
	it('reads the start number of an ordered list marker', () => {
		expect(orderedListNumber('2.')).toBe(2);
		expect(orderedListNumber('10)')).toBe(10);
		expect(orderedListNumber('-')).toBeNull();
		expect(orderedListNumber('1234567890.')).toBeNull();
	});
});
