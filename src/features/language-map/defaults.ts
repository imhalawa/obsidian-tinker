import type { LanguageEntry } from './language-entry';

export function defaultLanguages(platform: NodeJS.Platform): LanguageEntry[] {
	return [
		{ key: 'java', command: 'java {file}', extension: 'java', serverCommand: 'jdtls' },
		{
			key: 'python',
			command: platform === 'win32' ? 'python {file}' : 'python3 {file}',
			extension: 'py',
			serverCommand: 'pyright-langserver --stdio',
			env: { PYTHONUNBUFFERED: '1' },
		},
		{ key: 'go', command: 'go run {file}', extension: 'go', serverCommand: 'gopls' },
	];
}

export function findLanguage(
	languages: readonly LanguageEntry[],
	fenceWord: string,
): LanguageEntry | undefined {
	const word = fenceWord.toLowerCase();
	if (word === '') return undefined;
	return languages.find((entry) => entry.key.toLowerCase() === word);
}
