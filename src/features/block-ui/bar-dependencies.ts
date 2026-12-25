import type { SessionRegistry } from '../sessions';
import type { BarDirectory } from './bar-directory';
import type { TinkerSettings } from '../settings';

/** What both views of a block (editing and reading) need from the plugin. */
export interface BarDependencies {
	registry: SessionRegistry;
	directory: BarDirectory;
	getSettings(): TinkerSettings;
	/** Asks for the first-run notice when needed, then runs. */
	requestRun(path: string, index: number, language: string, code: string): void;
}
