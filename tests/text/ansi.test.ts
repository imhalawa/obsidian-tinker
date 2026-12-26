import { describe, expect, it } from 'vitest';
import { applyColorCode, endStyle, parseAnsi, styleCodes } from '../../src/text/ansi';

const esc = String.fromCharCode(27);
const run = (text: string) => parseAnsi(text, {});

describe('parseAnsi', () => {
	it('joins runs that a dropped code split but that share one style', () => {
		expect(run('x\u001b[2Ky\u001b[0mz').segments).toEqual([{ text: 'xyz', style: {} }]);
		const red = run('\u001b[31ma\u001b[2Kb\u001b[31mc').segments;
		expect(red.map((segment) => segment.text)).toEqual(['abc']);
	});

	it('gives plain text as one run with no style', () => {
		expect(run('hello').segments).toEqual([{ text: 'hello', style: {} }]);
	});

	it('colors the text after a color code until it is reset', () => {
		const { segments } = run(`a${esc}[31mb${esc}[0mc`);
		expect(segments).toEqual([
			{ text: 'a', style: {} },
			{ text: 'b', style: { foreground: { kind: 'palette', index: 1 } } },
			{ text: 'c', style: {} },
		]);
	});

	it('drops codes that are not colors, such as cursor moves', () => {
		expect(
			run(`a${esc}[2Kb${esc}[1;1Hc`)
				.segments.map((part) => part.text)
				.join(''),
		).toBe('abc');
	});

	it('keeps the style across chunks through `ended`', () => {
		const first = run(`${esc}[1mbold`);
		const second = parseAnsi('more', first.ended);
		expect(second.segments).toEqual([{ text: 'more', style: { bold: true } }]);
	});

	it('gives no empty runs', () => {
		expect(run(`${esc}[31m${esc}[0m`).segments).toEqual([]);
	});
});

describe('applyColorCode', () => {
	it.each([
		['bold', '1', { bold: true }],
		['dim', '2', { dim: true }],
		['italic', '3', { italic: true }],
		['underline', '4', { underline: true }],
		['inverse', '7', { inverse: true }],
		['bright red', '91', { foreground: { kind: 'palette', index: 9 } }],
		['red background', '41', { background: { kind: 'palette', index: 1 } }],
		['bright blue background', '104', { background: { kind: 'palette', index: 12 } }],
		['256 color from the first 16', '38;5;2', { foreground: { kind: 'palette', index: 2 } }],
		['256 color from the cube', '38;5;196', { foreground: { kind: 'rgb', hex: '#ff0000' } }],
		['256 color gray', '48;5;232', { background: { kind: 'rgb', hex: '#080808' } }],
		['true color', '38;2;18;52;86', { foreground: { kind: 'rgb', hex: '#123456' } }],
	])('reads %s', (_name, numbers, expected) => {
		expect(applyColorCode({}, numbers)).toEqual(expected);
	});

	it('combines codes in one sequence', () => {
		expect(applyColorCode({}, '1;31')).toEqual({
			bold: true,
			foreground: { kind: 'palette', index: 1 },
		});
	});

	it('treats an empty code as a reset', () => {
		expect(applyColorCode({ bold: true }, '')).toEqual({});
	});

	it('removes a color with 39 and 49, and bold with 22', () => {
		const style = applyColorCode({}, '1;31;42');
		expect(applyColorCode(style, '22;39;49')).toEqual({});
	});

	it('ignores a color number that is out of range', () => {
		expect(applyColorCode({}, '38;5;999')).toEqual({});
	});

	it.each([
		['a curly underline', '4:3', { underline: true }],
		['no underline', '4:0', {}],
		[
			'true color with a color space slot',
			'38:2::255:0:0',
			{ foreground: { kind: 'rgb', hex: '#ff0000' } },
		],
		[
			'true color without the slot',
			'38:2:1:2:3',
			{ foreground: { kind: 'rgb', hex: '#010203' } },
		],
		['256 colors with colons', '48:5:196', { background: { kind: 'rgb', hex: '#ff0000' } }],
	])('reads %s', (_name, numbers, expected) => {
		expect(applyColorCode({}, numbers)).toEqual(expected);
	});

	it('ignores a color code that is cut short, and keeps what was set', () => {
		const style = applyColorCode({}, '31');
		expect(applyColorCode(style, '38;5')).toEqual(style);
		expect(applyColorCode(style, '38;2;1;2')).toEqual(style);
	});

	it('ignores an unknown code and keeps the rest', () => {
		expect(applyColorCode({}, '999;1')).toEqual({ bold: true });
	});
});

describe('endStyle', () => {
	it('gives the same ending style as parseAnsi', () => {
		const text = `a${esc}[1;31mb${esc}[44mc`;
		expect(endStyle(text, {})).toEqual(parseAnsi(text, {}).ended);
	});
});

describe('styleCodes', () => {
	it('gives back a style that parses to the same style', () => {
		const style = endStyle(`${esc}[1;3;4;7;91;48;2;1;2;3m`, {});
		expect(endStyle(styleCodes(style), {})).toEqual(style);
	});

	it('is empty for the plain style', () => {
		expect(styleCodes({})).toBe('');
	});
});
