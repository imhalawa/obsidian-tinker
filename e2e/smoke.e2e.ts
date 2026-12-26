import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ObsidianApp } from './support/obsidian-app';
import { TinkerPage } from './support/tinker-page';

let app: ObsidianApp;
let page: TinkerPage;
beforeAll(async () => {
	app = await ObsidianApp.start();
	page = new TinkerPage(app);
});
afterAll(async () => {
	await app?.stop();
});

describe('Tinker in real Obsidian', () => {
	it('loads without errors', async () => {
		expect(await page.pluginLoaded()).toBe(true);
		expect(app.consoleErrors()).toEqual([]);
	});

	it('registers its commands', async () => {
		const ids = await page.commandIds('tinker:');
		expect(ids.sort()).toEqual([
			'tinker:clear-block',
			'tinker:focus-output',
			'tinker:interrupt-block',
			'tinker:restart-java-session',
			'tinker:run-block',
			'tinker:show-java-docs',
			'tinker:show-java-signature',
			'tinker:stop-all',
			'tinker:stop-block',
		]);
	});

	it('ships Java, Python and Go in the language map', async () => {
		const keys = await page.languageKeys();
		expect(keys).toEqual(['java', 'python', 'go']);
	});
});
