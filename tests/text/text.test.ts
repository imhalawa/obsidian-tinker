import { describe, expect, it } from 'vitest';
import {
	breaksFence,
	firstWord,
	isClosingFenceLine,
	isFileExtension,
	isWhitespace,
	normalizeNewlines,
	parseLanguageSettingKey,
	parseOpeningFenceLine,
	stripAnsi,
	withoutQuoteMarkers,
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
	it('removes quote markers', () => {
		expect(withoutQuoteMarkers('> > code')).toBe('code');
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
	it('recognizes a closing fence', () => {
		expect(isClosingFenceLine('> ````', '```')).toBe(true);
		expect(isClosingFenceLine('>   ```', '```')).toBe(true);
		expect(isClosingFenceLine('>\t```', '```')).toBe(true);
		expect(isClosingFenceLine('``', '```')).toBe(false);
		expect(isClosingFenceLine('```x', '```')).toBe(false);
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
});
