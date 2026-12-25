import { describe, expect, it } from 'vitest';
import { defaultLanguages, findLanguage } from '../../../src/features/language-map';

describe('defaultLanguages', () => {
	it('ships Java, Python and Go', () => {
		expect(defaultLanguages('linux').map((entry) => entry.key)).toEqual([
			'java',
			'python',
			'go',
		]);
	});

	it('runs Java with the source launcher', () => {
		expect(defaultLanguages('linux')[0]).toMatchObject({
			command: 'java {file}',
			extension: 'java',
		});
	});

	it('uses python3 on Linux and macOS, python on Windows', () => {
		expect(defaultLanguages('darwin')[1]?.command).toBe('python3 {file}');
		expect(defaultLanguages('win32')[1]?.command).toBe('python {file}');
	});

	it('asks Python for unbuffered output so prints show at once', () => {
		expect(defaultLanguages('linux')[1]?.env).toEqual({ PYTHONUNBUFFERED: '1' });
	});

	it('names a language server for each default', () => {
		expect(defaultLanguages('linux').map((entry) => entry.serverCommand)).toEqual([
			'jdtls',
			'pyright-langserver --stdio',
			'gopls',
		]);
	});
});

describe('findLanguage', () => {
	const languages = defaultLanguages('linux');

	it.each([
		['java', 'java'],
		['JAVA', 'java'],
		['py', undefined],
		['', undefined],
	])('finds %j', (word, key) => {
		expect(findLanguage(languages, word)?.key).toBe(key);
	});

	it('never matches an empty fence word to an entry with an empty name', () => {
		const withEmptyName = [{ key: '', command: 'x', extension: 'x' }];
		expect(findLanguage(withEmptyName, '')).toBeUndefined();
	});
});
