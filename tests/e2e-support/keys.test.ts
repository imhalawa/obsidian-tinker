import { describe, expect, it } from 'vitest';
import { parseKey } from '../../e2e/support/keys';

describe('parseKey', () => {
	it('keeps a shortcut letter as typed, with only the named modifiers', () => {
		const press = parseKey('Ctrl+D');
		expect(press).toMatchObject({ key: 'd', modifiers: 2, text: null, keyCode: 68 });
	});

	it('types a plain letter', () => {
		expect(parseKey('a')).toMatchObject({ key: 'a', modifiers: 0, text: 'a' });
	});

	it('types the shifted character of a digit or a bracket with Shift', () => {
		expect(parseKey('Shift+1')).toMatchObject({
			key: '!',
			code: 'Digit1',
			keyCode: 49,
			text: '!',
		});
		expect(parseKey('Shift+[')).toMatchObject({ key: '{', code: 'BracketLeft', text: '{' });
		expect(parseKey('Shift+/')).toMatchObject({ key: '?', code: 'Slash', text: '?' });
		expect(parseKey('1')).toMatchObject({ key: '1', text: '1' });
	});

	it('types a capital letter only with Shift', () => {
		expect(parseKey('Shift+M')).toMatchObject({ key: 'M', modifiers: 8, text: 'M' });
	});

	it('combines modifiers', () => {
		expect(parseKey('Ctrl+Shift+ArrowUp')).toMatchObject({
			key: 'ArrowUp',
			modifiers: 10,
			text: null,
			keyCode: 38,
		});
	});

	it('knows F1, which shows the docs of a name', () => {
		expect(parseKey('F1')).toMatchObject({ key: 'F1', code: 'F1', keyCode: 112, text: null });
	});

	it('refuses a key it does not know', () => {
		expect(() => parseKey('Ctrl+Nope')).toThrow();
	});
});
