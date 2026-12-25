import { FileSystemAdapter, type App } from 'obsidian';
import { tmpdir } from 'node:os';

/** The folder of the vault on disk. Falls back to the temp folder when the vault is not a plain folder. */
export function vaultFolder(app: App): string {
	return app.vault.adapter instanceof FileSystemAdapter
		? app.vault.adapter.getBasePath()
		: tmpdir();
}
