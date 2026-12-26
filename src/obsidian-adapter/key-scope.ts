import { Scope, type App } from 'obsidian';

/**
 * Pushes a scope that takes every key, so the app's hotkeys do not run (Ctrl+D would delete
 * a paragraph of the note). Returns undefined from the handler: the key itself is untouched
 * and still reaches the focused field. Returns the call that pops the scope.
 */
export function holdAppKeys(app: App): () => void {
	const scope = new Scope();
	scope.register(null, null, () => undefined);
	app.keymap.pushScope(scope);
	return () => app.keymap.popScope(scope);
}

/**
 * Pushes a scope that takes F1, so Obsidian's own hotkey on it (Open help) does not run and the
 * key reaches the editor. Every other key goes on to the app. Returns the call that pops the scope.
 */
export function holdHelpKey(app: App): () => void {
	const scope = new Scope(app.scope);
	scope.register([], 'F1', () => undefined);
	app.keymap.pushScope(scope);
	return () => app.keymap.popScope(scope);
}
