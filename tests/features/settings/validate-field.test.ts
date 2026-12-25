import { describe, expect, it } from 'vitest';
import { validateField } from '../../../src/features/settings';

describe('validateField', () => {
	it.each([
		['key', 'kotlin'],
		['command', 'kotlinc {file}'],
		['extension', 'kt'],
		['serverCommand', 'kotlin-language-server'],
		['serverCommand', ''],
	] as const)('accepts a good %s', (field, value) => {
		expect(validateField(field, value, [])).toBe('');
	});

	it.each([
		['key', '', 'Give the language a name.'],
		['key', 'two words', 'The name is one word with no spaces.'],
		['command', '', 'Give a command to run.'],
		['command', 'java "x', 'The command has an unclosed quote.'],
		['extension', '.java', 'Write the extension without a dot, like java.'],
		['serverCommand', 'jdtls "x', 'The language server command has an unclosed quote.'],
	] as const)('explains a bad %s %j', (field, value, message) => {
		expect(validateField(field, value, [])).toBe(message);
	});

	it('rejects a name another language already uses, without case', () => {
		expect(validateField('key', 'Java', ['java'])).toBe(
			'Another language already uses this name.',
		);
	});

	it('does not fail a field because another field is still empty', () => {
		expect(validateField('command', 'go run {file}', [])).toBe('');
	});
});
