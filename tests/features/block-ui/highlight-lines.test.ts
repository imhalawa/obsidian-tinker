import { describe, expect, it } from 'vitest';
import { highlightLines, type Highlighter } from '../../../src/features/block-ui/highlighter';

const plain = (...lines: string[]) => lines.map((text) => (text ? [{ text, classes: [] }] : []));

describe('highlightLines', () => {
	it('gives every line of the code, empty ones too', () => {
		expect(highlightLines('a\n\nb', 'python', null)).toEqual(plain('a', '', 'b'));
	});

	it('gives one empty line for empty code', () => {
		expect(highlightLines('', 'python', null)).toEqual([[]]);
	});

	it('shows plain code when the language has no grammar', () => {
		const highlighter: Highlighter = { tokenize: () => null };
		expect(highlightLines('x = 1', 'brainfuck', highlighter)).toEqual(plain('x = 1'));
	});

	it('shows plain code when the highlighter fails', () => {
		const highlighter: Highlighter = {
			tokenize: () => {
				throw new Error('broken grammar');
			},
		};
		expect(highlightLines('x = 1', 'python', highlighter)).toEqual(plain('x = 1'));
	});

	it('asks for the grammar of a language in lower case', () => {
		const asked: string[] = [];
		const highlighter: Highlighter = {
			tokenize: (_code, language) => (asked.push(language), null),
		};
		highlightLines('x', 'Python', highlighter);
		expect(asked).toEqual(['python']);
	});

	it('does not colour a huge block, so the note still draws', () => {
		let asked = false;
		const highlighter: Highlighter = {
			tokenize: () => {
				asked = true;
				return [];
			},
		};
		const code = 'x\n'.repeat(60_000);
		expect(highlightLines(code, 'python', highlighter)).toHaveLength(60_001);
		expect(asked).toBe(false);
	});

	it('names the classes of a token and keeps the text around it', () => {
		const highlighter: Highlighter = {
			tokenize: () => [{ types: ['keyword'], content: ['def'] }, ' f'],
		};
		expect(highlightLines('def f', 'python', highlighter)).toEqual([
			[
				{ text: 'def', classes: ['tinker-tok-keyword'] },
				{ text: ' f', classes: [] },
			],
		]);
	});

	it('gives a token with an alias both classes, and a nested token only its own', () => {
		const highlighter: Highlighter = {
			tokenize: () => [
				{
					types: ['string', 'triple-quoted-string'],
					content: ['"', { types: ['interpolation'], content: ['x'] }],
				},
			],
		};
		expect(highlightLines('"x', 'python', highlighter)).toEqual([
			[
				{ text: '"', classes: ['tinker-tok-string', 'tinker-tok-triple-quoted-string'] },
				{ text: 'x', classes: ['tinker-tok-interpolation'] },
			],
		]);
	});

	it('cuts a token that runs over several lines, each line keeping its colour', () => {
		const highlighter: Highlighter = {
			tokenize: () => ['a ', { types: ['string'], content: ['"""one\ntwo"""'] }],
		};
		expect(highlightLines('a """one\ntwo"""', 'python', highlighter)).toEqual([
			[
				{ text: 'a ', classes: [] },
				{ text: '"""one', classes: ['tinker-tok-string'] },
			],
			[{ text: 'two"""', classes: ['tinker-tok-string'] }],
		]);
	});
});
