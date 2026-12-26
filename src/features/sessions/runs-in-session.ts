import { sessionLanguageOf } from '../session';
import { hasPackageLine } from './has-package-line';

/**
 * True when a block runs in the shared session of its note. Only Java does for now, and only
 * when the user left sharing on. A block with a package line always runs on its own.
 */
export function runsInSession(languageKey: string, code: string, shareJava: boolean): boolean {
	return shareJava && sessionLanguageOf(languageKey) === 'java' && !hasPackageLine(code);
}
