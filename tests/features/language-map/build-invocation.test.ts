import { describe, expect, it } from 'vitest';
import { buildInvocation, type LanguageEntry } from '../../../src/features/language-map';

const java: LanguageEntry = { key: 'java', command: 'java {file}', extension: 'java' };

describe('buildInvocation', () => {
	it('replaces {file} with the file path as one argument', () => {
		expect(buildInvocation(java, '/tmp/run 1/Main.java')).toEqual({
			program: 'java',
			args: ['/tmp/run 1/Main.java'],
		});
	});

	it('replaces {file} inside a larger argument', () => {
		const entry = { ...java, command: 'tool --input={file} -x' };
		expect(buildInvocation(entry, '/a/b.java').args).toEqual(['--input=/a/b.java', '-x']);
	});

	it('appends nothing when the command has no {file}', () => {
		const entry = { ...java, command: 'echo hello' };
		expect(buildInvocation(entry, '/a/b.java')).toEqual({ program: 'echo', args: ['hello'] });
	});

	it('does not interpret a file path that looks like shell syntax', () => {
		expect(buildInvocation(java, '/tmp/$(rm -rf x);a/Main.java').args).toEqual([
			'/tmp/$(rm -rf x);a/Main.java',
		]);
	});

	it('fails for an empty command', () => {
		expect(() => buildInvocation({ ...java, command: ' ' }, '/a')).toThrowError(
			'The command is empty',
		);
	});

	it('fails for an empty program', () => {
		expect(() => buildInvocation({ ...java, command: '"" x' }, '/a')).toThrowError(
			'The command is empty',
		);
	});
});
