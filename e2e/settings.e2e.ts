import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ObsidianApp, waitFor } from './support/obsidian-app';
import { TinkerPage } from './support/tinker-page';

let app: ObsidianApp;
let page: TinkerPage;
beforeAll(async () => {
	app = await ObsidianApp.start();
	page = new TinkerPage(app);
});
afterAll(async () => {
	await page?.closeSettings().catch(() => undefined);
	await app?.stop();
});

describe('the settings tab in real Obsidian', () => {
	it('shows the language list and the block and output settings', async () => {
		await page.openSettingsTab();
		const names = await waitFor('the Tinker settings', async () => {
			const found = await page.settingsRowNames();
			return found.includes('Line numbers') ? found : null;
		});
		for (const name of [
			'Add language',
			'Line numbers',
			'Wrap long lines',
			'Lines kept per block',
			'Terminal height in lines',
		])
			expect(names).toContain(name);
		expect(app.consoleErrors()).toEqual([]);
	});

	it('changes a setting when its switch is clicked', async () => {
		await page.openSettingsTab();
		await waitFor('the Tinker settings', async () =>
			(await page.settingsRowNames()).includes('Wrap long lines') ? true : null,
		);
		const before = await app.evaluate<boolean>('app.plugins.plugins.tinker.settings.wrapLines');
		await page.clickSettingsToggle('Wrap long lines');
		await waitFor('the setting to change', async () =>
			(await app.evaluate<boolean>('app.plugins.plugins.tinker.settings.wrapLines')) !==
			before
				? true
				: null,
		);
	});
});
