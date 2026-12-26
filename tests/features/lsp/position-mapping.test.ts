import { describe, expect, it } from 'vitest';
import {
	bodyPrefixes,
	mapRangeToNote,
	noteToVirtual,
	virtualToNote,
} from '../../../src/features/lsp';
import { findFences } from '../../../src/features/blocks';

const cut = (removed: number) => ({ removed, padding: 0 });

// Note lines: 4 is the opening fence, 5 and 6 are the body, 7 is the closing fence.
const plain = { openLine: 4, closeLine: 7, prefixes: [cut(0), cut(0)], body: 'abc\nde' };
const indented = { openLine: 4, closeLine: 7, prefixes: [cut(4), cut(4)], body: 'abc\nde' };
const windows = { openLine: 4, closeLine: 7, prefixes: [cut(0), cut(0)], body: 'abc\r\nde' };
const emoji = { openLine: 4, closeLine: 7, prefixes: [cut(0), cut(0)], body: 'a😀b\nde' };

describe('noteToVirtual', () => {
	it.each([
		['first body line, no context', plain, 5, 2, 0, { line: 0, character: 2 }],
		['second body line, no context', plain, 6, 1, 0, { line: 1, character: 1 }],
		['first body line with 3 context lines', plain, 5, 0, 3, { line: 3, character: 0 }],
		['a character after the prefix', indented, 5, 6, 0, { line: 0, character: 2 }],
		['a cursor inside the prefix, clamped to 0', indented, 5, 2, 0, { line: 0, character: 0 }],
		['a cursor past the end of the line, clamped', plain, 5, 9, 0, { line: 0, character: 3 }],
		[
			'a cursor after a carriage return, clamped before it',
			windows,
			5,
			4,
			0,
			{ line: 0, character: 3 },
		],
		['a cursor after an emoji', emoji, 5, 3, 0, { line: 0, character: 3 }],
		['a cursor on the opening fence line', plain, 4, 0, 0, null],
		['a cursor on the closing fence line', plain, 7, 0, 0, null],
		['a cursor above the block', plain, 2, 0, 0, null],
		['a cursor below the block', plain, 9, 0, 0, null],
	])('maps %s', (_name, fence, line, character, lineOffset, expected) => {
		expect(noteToVirtual({ line, character }, fence, lineOffset)).toEqual(expected);
	});
});

describe('virtualToNote', () => {
	it.each([
		['first body line, no context', plain, 0, 2, 0, { line: 5, character: 2 }],
		['second body line with 3 context lines', plain, 4, 1, 3, { line: 6, character: 1 }],
		['a character gets the prefix added', indented, 0, 2, 0, { line: 5, character: 6 }],
		['a character past the line end, clamped', plain, 0, 9, 0, { line: 5, character: 3 }],
		['a carriage return is not counted', windows, 0, 9, 0, { line: 5, character: 3 }],
		['a character after an emoji counts two units', emoji, 0, 4, 0, { line: 5, character: 4 }],
		['a line in the context', plain, 2, 0, 3, null],
		['a line beyond the body', plain, 2, 0, 0, null],
		['a negative line', plain, -1, 0, 0, null],
	])('maps %s', (_name, fence, line, character, lineOffset, expected) => {
		expect(virtualToNote({ line, character }, fence, lineOffset)).toEqual(expected);
	});
});

describe('mapRangeToNote', () => {
	const range = (a: number, b: number, c: number, d: number) => ({
		start: { line: a, character: b },
		end: { line: c, character: d },
	});

	it.each([
		['a range inside the body', plain, range(3, 1, 3, 2), 3, range(5, 1, 5, 2)],
		['a range over two body lines', plain, range(3, 1, 4, 2), 3, range(5, 1, 6, 2)],
		['a range wholly in the context', plain, range(0, 0, 2, 5), 3, null],
		['a range ending on the last context line', plain, range(1, 0, 2, 9), 3, null],
		[
			'a range starting in the context, clamped to the block start',
			indented,
			range(1, 2, 3, 1),
			3,
			range(5, 4, 5, 5),
		],
		['a range ending where the block starts', plain, range(1, 0, 3, 0), 3, null],
		['a range starting beyond the body', plain, range(5, 0, 5, 1), 3, null],
		[
			'a range ending beyond the body, clamped to the body end',
			plain,
			range(3, 1, 9, 0),
			3,
			range(5, 1, 6, 2),
		],
	])('maps %s', (_name, fence, input, lineOffset, expected) => {
		expect(mapRangeToNote(input, fence, lineOffset)).toEqual(expected);
	});
});

const quoteNote = ['> ```go', '>x', '> ```'];
const empty = { openLine: 4, closeLine: 5, prefixes: [], body: '' };
const oneBlank = { openLine: 4, closeLine: 6, prefixes: [cut(0)], body: '' };

describe('bodyPrefixes', () => {
	it.each([
		[
			'a quote line that lost only one character',
			quoteNote,
			{ openLine: 0, closeLine: 2, body: 'x' },
			[1],
		],
		[
			'list lines with different indents',
			['- ```go', '  a', '    b', '  ```'],
			{ openLine: 0, closeLine: 3, body: 'a\n  b' },
			[2, 2],
		],
		[
			'carriage returns on both sides',
			['```', 'ab\r', '```'],
			{ openLine: 0, closeLine: 2, body: 'ab\r' },
			[0],
		],
		['a fence with no body line', ['```', '```'], { openLine: 0, closeLine: 1, body: '' }, []],
	])('measures %s', (_name, noteLines, fence, expected) => {
		expect(bodyPrefixes(noteLines, fence)).toEqual(expected.map(cut));
	});
});

describe('bodyPrefixes on text the parser rewrote', () => {
	it.each([
		[
			'a quote line with a tab that was removed only partly',
			['>\t```py', '  > \tx', '>\t```'],
			'  x',
			{ removed: 5, padding: 2 },
		],
		[
			'a NUL character, which the parser replaces',
			['```', 'a\0b', '```'],
			'a\uFFFDb',
			{ removed: 0, padding: 0 },
		],
	])('measures %s', (_name, noteLines, body, expected) => {
		expect(bodyPrefixes(noteLines, { openLine: 0, closeLine: 2, body })).toEqual([expected]);
	});
});

describe('prefixes that differ per line', () => {
	it('maps a cursor after x in a quote to virtual character 1', () => {
		const block = { openLine: 0, closeLine: 2, prefixes: [cut(1)], body: 'x' };
		expect(noteToVirtual({ line: 1, character: 2 }, block, 0)).toEqual({
			line: 0,
			character: 1,
		});
	});

	it('maps a virtual character back using the prefix of its own line', () => {
		const block = { openLine: 0, closeLine: 3, prefixes: [cut(1), cut(3)], body: 'x\ny' };
		expect(virtualToNote({ line: 1, character: 1 }, block, 0)).toEqual({
			line: 2,
			character: 4,
		});
	});

	it('maps a range over lines with different prefixes', () => {
		const block = { openLine: 0, closeLine: 3, prefixes: [cut(1), cut(3)], body: 'x\ny' };
		const input = { start: { line: 0, character: 0 }, end: { line: 1, character: 1 } };
		expect(mapRangeToNote(input, block, 0)).toEqual({
			start: { line: 1, character: 1 },
			end: { line: 2, character: 4 },
		});
	});
});

describe('a block with no body lines', () => {
	it('rejects a note position', () => {
		expect(noteToVirtual({ line: 5, character: 0 }, empty, 0)).toBeNull();
	});

	it('rejects a virtual position', () => {
		expect(virtualToNote({ line: 0, character: 0 }, empty, 0)).toBeNull();
	});

	it('rejects a range', () => {
		const input = { start: { line: 0, character: 0 }, end: { line: 1, character: 0 } };
		expect(mapRangeToNote(input, empty, 0)).toBeNull();
	});

	it('still maps the one blank body line of another block', () => {
		expect(noteToVirtual({ line: 5, character: 0 }, oneBlank, 0)).toEqual({
			line: 0,
			character: 0,
		});
	});
});

describe('a tab that the parser removed only partly', () => {
	// The list indent takes two of the tab's four columns. The other two reach the body as spaces.
	const note = ['- item', '  ```python', '\tcou', '  ```'];
	const [fence] = findFences(note.join('\n'));
	if (!fence) throw new Error('the note has no fence');
	const block = { ...fence, prefixes: bodyPrefixes(note, fence) };

	it.each([
		['before the tab', 0, 0],
		['after the tab', 1, 2],
		['at the end of the line', 4, 5],
	])('maps a note cursor %s to the virtual file', (_name, character, expected) => {
		expect(noteToVirtual({ line: 2, character }, block, 0)).toEqual({
			line: 0,
			character: expected,
		});
	});

	it.each([
		['at the first synthesized space', 0, 0],
		['between the synthesized spaces', 1, 0],
		['after the synthesized spaces', 2, 1],
		['at the end of the line', 5, 4],
	])('maps a virtual cursor %s to the note', (_name, character, expected) => {
		expect(virtualToNote({ line: 0, character }, block, 0)).toEqual({
			line: 2,
			character: expected,
		});
	});

	it.each([
		['over the whole indent', 0, 2, 0, 1],
		['ending between the synthesized spaces', 0, 1, 0, 1],
		['starting between the synthesized spaces', 1, 3, 0, 2],
		['of no width between the synthesized spaces', 1, 1, 0, 0],
		['over code after the tab', 2, 5, 1, 4],
	])('maps a range %s', (_name, from, to, noteFrom, noteTo) => {
		const range = { start: { line: 0, character: from }, end: { line: 0, character: to } };
		expect(mapRangeToNote(range, block, 0)).toEqual({
			start: { line: 2, character: noteFrom },
			end: { line: 2, character: noteTo },
		});
	});

	it('starts a range from an earlier block before the tab', () => {
		const range = { start: { line: 0, character: 0 }, end: { line: 1, character: 2 } };
		expect(mapRangeToNote(range, block, 1)).toEqual({
			start: { line: 2, character: 0 },
			end: { line: 2, character: 1 },
		});
	});
});
