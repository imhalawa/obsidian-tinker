import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ObsidianApp, waitFor } from './support/obsidian-app';
import { TinkerPage } from './support/tinker-page';

// Needs a JDK 25 or newer on PATH, as Java help itself does.
let app: ObsidianApp;
let page: TinkerPage;
let foldersBefore: string[] = [];
beforeAll(async () => {
	app = await ObsidianApp.start();
	page = new TinkerPage(app);
});
afterAll(async () => {
	await app?.stop();
});

/** Line 3, counted from 0, is the wrong one. */
const note = '# Java\n\n```java\nString greeting = missing;\n```\n';

const newHelperFolders = async () =>
	(await page.javaHelperFolders()).filter((folder) => !foldersBefore.includes(folder));

const waitForErrors = (expected: string[]) =>
	waitFor(
		`errors ${JSON.stringify(expected)}`,
		async () =>
			JSON.stringify(await page.errorTexts()) === JSON.stringify(expected) ? true : null,
		// Under the test timeout, so a failure shows this message.
		160,
	);

const pause = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds));

describe('Java errors in a note', () => {
	it('starts no Java when a note opens', async () => {
		foldersBefore = await page.javaHelperFolders();
		await page.openNote('Other.md', 'Prose only.\n');
		await page.openNote('Errors.md', note);
		// The same tab, so the editor with the focus takes another note and then this one again.
		await page.openInSameTab('Other.md');
		await page.openInSameTab('Errors.md');
		await pause(2000);
		expect(await newHelperFolders()).toEqual([]);
		expect(await page.errorTexts()).toEqual([]);
	});

	it('underlines the wrong line once the block is edited', async () => {
		await page.focusEditor(3);
		await page.pressKeys('End', 'Enter');
		await waitForErrors(['missing']);
		expect(await newHelperFolders()).toHaveLength(1);
	});

	it('says what is wrong on hover, in light and dark', async () => {
		for (const theme of ['light', 'dark'] as const) {
			await page.app.setTheme(theme);
			expect(await page.hoverError()).toContain('Error: cannot find symbol');
			await page.shoot('java-error', theme);
		}
	});

	it('takes the underline away when the line is fixed', async () => {
		// The declaration goes above, so the underlined word itself is never touched.
		await page.focusEditor(3);
		await app.insertText('String missing;');
		await page.pressKeys('Enter');
		await waitForErrors([]);
		await pause(1000);
		expect(await page.errorTexts()).toEqual([]);
	});

	it('stops Java when the plugin is turned off', async () => {
		await app.disablePlugin();
		await waitFor('the helper to end', async () =>
			(await newHelperFolders()).length === 0 ? true : null,
		);
		await app.enablePlugin();
	});

	it('says in the settings, not in a notice, when Java is missing', async () => {
		await page.closeNotes();
		await page.setCommand('java', 'tinker-no-such-java {file}');
		await page.openNote('Missing.md', note);
		await page.focusEditor(3);
		await page.pressKeys('End', 'Enter');
		await pause(1000);
		await page.openSettingsTab();
		await waitFor('the message', async () =>
			(await page.settingsText()).includes('Java was not found.') ? true : null,
		);
		await page.closeSettings();
		expect(await page.errorTexts()).toEqual([]);
		expect(app.consoleErrors()).toEqual([]);
	});
});
