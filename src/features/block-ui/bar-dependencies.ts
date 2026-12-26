import type { SessionRegistry } from '../sessions';
import type { BarDirectory } from './bar-directory';
import type { TinkerSettings } from '../settings';
import type { Highlighter } from './highlighter';

/** What both views of a block (editing and reading) need from the plugin. */
export interface BarDependencies {
	registry: SessionRegistry;
	directory: BarDirectory;
	getSettings(): TinkerSettings;
	/** Calls the listener when the settings are saved. Returns the way to stop listening. */
	onSettingsChange(listener: () => void): () => void;
	/** Shows a tooltip on hover. Called again with new words when a button is renamed. */
	setTooltip(element: HTMLElement, text: string): void;
	/** Keeps the app's hotkeys from editing the note while the output has focus. Returns the call that gives them back. */
	holdKeys(): () => void;
	/** The code highlighter of the app. Nothing when it cannot be loaded. */
	loadHighlighter(): Promise<Highlighter | null>;
	/** True when the block runs in the Java session of its note and that session is up. */
	canRestartJavaSession(path: string, language: string, code: string): boolean;
	/** Ends the Java session of the note and starts a new one. Its variables are lost. */
	restartJavaSession(path: string): void;
	/** Asks for the first-run notice when needed, then runs. */
	requestRun(path: string, index: number, language: string, code: string): void;
}
