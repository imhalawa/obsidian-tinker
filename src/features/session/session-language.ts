export type SessionLanguage = 'python' | 'java';

const sessionLanguages: readonly SessionLanguage[] = ['python', 'java'];

/** The language of a language-map key that has a driver, or undefined when the key runs standalone. */
export function sessionLanguageOf(key: string): SessionLanguage | undefined {
	const lower = key.toLowerCase();
	return sessionLanguages.find((language) => language === lower);
}
