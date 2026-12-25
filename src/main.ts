import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MarkdownView, Plugin, type TAbstractFile, TFile } from 'obsidian';
import type { Extension } from '@codemirror/state';
import {
	BarDirectory,
	createEditorExtension,
	createReadingViewProcessor,
	type BarDependencies,
} from './features/block-ui';
import { registerBlockCommands } from './features/commands';
import { askFirstRun } from './features/first-run';
import { SavedOutputStore } from './features/saved-output';
import { startRun } from './features/runner';
import { SessionRegistry } from './features/sessions';
import { parseSettings, type TinkerSettings } from './features/settings';
import { TinkerSettingTab } from './features/settings/settings-tab';
import { windowScheduler } from './obsidian-adapter/scheduler';
import { vaultFolder } from './obsidian-adapter/vault-folder';

export default class TinkerPlugin extends Plugin {
	settings: TinkerSettings = parseSettings(null, process.platform);
	private store = new SavedOutputStore();
	private registry!: SessionRegistry;
	private readonly directory = new BarDirectory();
	private readonly editorExtensions: Extension[] = [];

	async onload(): Promise<void> {
		const raw: unknown = await this.loadData();
		const saved = typeof raw === 'object' && raw !== null ? raw : {};
		this.settings = parseSettings(
			'settings' in saved ? saved.settings : null,
			process.platform,
		);
		this.store = SavedOutputStore.fromData('saved' in saved ? saved.saved : null);
		this.registry = new SessionRegistry({
			getSettings: () => this.settings,
			tempRoot: join(tmpdir(), 'tinker'),
			workingDirectory: () => vaultFolder(this.app),
			store: this.store,
			persist: () => void this.saveAll(),
			now: () => Date.now(),
			scheduler: windowScheduler,
			start: startRun,
		});

		const dependencies: BarDependencies = {
			registry: this.registry,
			directory: this.directory,
			getSettings: () => this.settings,
			requestRun: (path, index, language, code) =>
				void this.requestRun(path, index, language, code),
		};
		this.editorExtensions.push(createEditorExtension(dependencies));
		this.registerEditorExtension(this.editorExtensions);
		this.registerMarkdownPostProcessor(
			createReadingViewProcessor(dependencies, async (path) => {
				const file = this.app.vault.getAbstractFileByPath(path);
				return file instanceof TFile ? this.app.vault.cachedRead(file) : '';
			}),
		);
		registerBlockCommands(this, {
			registry: this.registry,
			directory: this.directory,
			getLanguages: () => this.settings.languages,
			requestRun: (path, index, language, code) =>
				dependencies.requestRun(path, index, language, code),
		});
		this.addSettingTab(new TinkerSettingTab(this.app, this));

		this.registerEvent(
			this.app.workspace.on('layout-change', () => {
				const open = new Set<string>();
				this.app.workspace.iterateAllLeaves((leaf) => {
					if (leaf.view instanceof MarkdownView && leaf.view.file)
						open.add(leaf.view.file.path);
				});
				this.registry.stopClosedNotes(open);
			}),
		);
		this.registerEvent(
			this.app.vault.on('rename', (file: TAbstractFile, oldPath: string) => {
				if (file instanceof TFile) this.registry.rename(oldPath, file.path);
			}),
		);
		this.registerEvent(
			this.app.vault.on('delete', (file: TAbstractFile) => {
				if (file instanceof TFile) this.registry.removeNote(file.path);
			}),
		);
	}

	onunload(): void {
		this.registry.disposeAll();
	}

	async saveSettings(): Promise<void> {
		await this.saveAll();
		this.editorExtensions.length = 0;
		this.editorExtensions.push(
			createEditorExtension({
				registry: this.registry,
				directory: this.directory,
				getSettings: () => this.settings,
				requestRun: (path, index, language, code) =>
					void this.requestRun(path, index, language, code),
			}),
		);
		this.app.workspace.updateOptions();
	}

	private barDependencies(): BarDependencies {
		return {
			registry: this.registry,
			directory: this.directory,
			getSettings: () => this.settings,
			requestRun: (path, index, language, code) =>
				void this.requestRun(path, index, language, code),
		};
	}

	private async saveAll(): Promise<void> {
		await this.saveData({ settings: this.settings, saved: this.store.toData() });
	}

	private async requestRun(
		path: string,
		index: number,
		language: string,
		code: string,
	): Promise<void> {
		if (!this.settings.noticeAccepted) {
			if (!(await askFirstRun(this.app))) return;
			this.settings.noticeAccepted = true;
			await this.saveAll();
		}
		this.registry.run(path, index, language, code);
	}
}
