import { Notice, Plugin } from 'obsidian';
import { SavedOutputStore } from './features/saved-output';
import { parseSettings, type TinkerSettings } from './features/settings';
import { TinkerSettingTab } from './features/settings/settings-tab';

export default class TinkerPlugin extends Plugin {
	settings: TinkerSettings = parseSettings(null, process.platform);
	private store = new SavedOutputStore();

	async onload(): Promise<void> {
		const raw: unknown = await this.loadData().catch(() => {
			new Notice('Tinker could not read its saved data. Starting with the defaults.');
			return null;
		});
		const saved = typeof raw === 'object' && raw !== null ? raw : {};
		this.settings = parseSettings(
			'settings' in saved ? saved.settings : null,
			process.platform,
		);
		this.store = SavedOutputStore.fromData('saved' in saved ? saved.saved : null);
		this.addSettingTab(new TinkerSettingTab(this.app, this));
	}

	async saveSettings(): Promise<void> {
		await this.saveData({ settings: this.settings, saved: this.store.toData() });
	}
}
