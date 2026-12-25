import { describe, expect, it } from 'vitest';
import { validateEntry, type LanguageEntry } from '../../../src/features/language-map';

const valid: LanguageEntry = { key: 'java', command: 'java {file}', extension: 'java' };

describe('validateEntry', () => {
	it('accepts a valid entry', () => {
		expect(validateEntry(valid, [])).toEqual([]);
	});

	it.each([
		['an empty name', { key: '' }, 'Give the language a name.'],
		['a name with spaces', { key: 'my lang' }, 'The name is one word with no spaces.'],
		['a name with a fence character', { key: 'a`b' }, 'The name is one word with no spaces.'],
		['an empty command', { command: '' }, 'Give a command to run.'],
		['an unclosed quote', { command: 'x "a' }, 'The command has an unclosed quote.'],
		[
			'an extension with a dot',
			{ extension: '.java' },
			'Write the extension without a dot, like java.',
		],
		[
			'an extension with a slash',
			{ extension: 'a/b' },
			'Write the extension without a dot, like java.',
		],
		['an empty extension', { extension: '' }, 'Write the extension without a dot, like java.'],
	])('reports %s', (_name, change, message) => {
		expect(validateEntry({ ...valid, ...change }, [])).toEqual([message]);
	});

	it('reports a name that another language already uses', () => {
		expect(validateEntry(valid, ['go', 'java'])).toEqual([
			'Another language already uses this name.',
		]);
	});

	it('compares names without case', () => {
		expect(validateEntry({ ...valid, key: 'Java' }, ['java'])).toEqual([
			'Another language already uses this name.',
		]);
	});

	it('reports an unclosed quote in the server command', () => {
		expect(validateEntry({ ...valid, serverCommand: 'jdtls "x' }, [])).toEqual([
			'The language server command has an unclosed quote.',
		]);
	});

	it.each([['""'], ["'' {file}"]])('rejects the empty program in %s', (command) => {
		expect(validateEntry({ ...valid, command }, [])).toEqual(['Give a command to run.']);
	});

	it('rejects {file} as the program', () => {
		expect(validateEntry({ ...valid, command: '{file} x' }, [])).toEqual([
			'The command cannot start with {file}.',
		]);
	});

	it('treats a blank server command as unset', () => {
		expect(validateEntry({ ...valid, serverCommand: '   ' }, [])).toEqual([]);
	});
});
