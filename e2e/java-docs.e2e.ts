import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ObsidianApp, waitFor } from './support/obsidian-app';
import { TinkerPage } from './support/tinker-page';

// Needs a JDK 25 or newer on PATH, as Java help itself does.
let app: ObsidianApp;
let page: TinkerPage;
beforeAll(async () => {
	app = await ObsidianApp.start();
	page = new TinkerPage(app);
});
afterAll(async () => {
	await app?.stop();
});

// Line 5, counted from 0, has a wrong type, and line 6 is empty inside the block.
const note =
	'# Java\n\n```java\n/** Doubles a number. */\nint twice(int n) { return n * 2; }\nString word = twice(2);\n\n```\n';

/** Mod is Cmd on macOS. */
const signatureKey = process.platform === 'darwin' ? 'Meta+Shift+ ' : 'Ctrl+Shift+ ';

const gone = (className: string) =>
	waitFor(`.${className} to close`, async () =>
		(await page.textOf(className)) === null ? true : null,
	);

describe('Java docs and signature help', () => {
	it('starts no Java when the pointer only rests on a name', async () => {
		const before = await page.javaHelperFolders();
		await page.openNote('Docs.md', note);
		await page.waitForBars(1);
		await page.hoverWord('String word', 'twice');
		// Longer than the hover delay and the time a helper takes to make its folder.
		await new Promise((resolve) => setTimeout(resolve, 2000));

		expect(await page.javaHelperFolders()).toEqual(before);
		expect(await page.textOf('tinker-docs-tooltip')).toBeNull();
		await app.hover(0, 0);
		await page.closeNotes();
	});

	it('shows a call’s signature and a name’s docs, beside errors, and closes them on Escape', async () => {
		await page.openNote('Docs.md', note);
		await page.waitForBars(1);
		await page.focusEditor(6);
		await app.insertText('twice(');
		// Java starts with the first typing, so ask again until it answers.
		await waitFor(
			'the signature',
			async () => {
				await page.pressKeys(signatureKey);
				await new Promise((resolve) => setTimeout(resolve, 1000));
				return (await page.textOf('tinker-signature-tooltip')) === null ? null : true;
			},
			// Each try takes over a second. All of them end before the test times out.
			60,
		);
		expect(await page.textOf('tinker-signature-tooltip')).toBe(
			'int twice(int n)Doubles a number.',
		);
		expect(await page.textOf('tinker-active-parameter')).toBe('int n');
		await page.shoot('java-signature', 'light');
		await page.shoot('java-signature', 'dark');
		await page.pressKeys('Escape');
		await gone('tinker-signature-tooltip');

		await page.setLine(6, '');
		await waitFor('the error', async () =>
			(await page.errorTexts()).join() === 'twice(2)' ? true : null,
		);
		for (const theme of ['light', 'dark'] as const) {
			await page.app.setTheme(theme);
			// The docs of the theme before would pass for these.
			await app.hover(0, 0);
			await gone('tinker-docs-tooltip');
			await page.hoverWord('String word', 'twice');
			await page.waitForText('tinker-docs-tooltip', 'Doubles a number.');
			expect(await page.textOf('tinker-error-tooltip')).toContain('incompatible types');
			await page.shoot('java-docs-with-error', theme);
		}
		await page.pressKeys('Escape');
		await gone('tinker-docs-tooltip');
		await app.hover(0, 0);

		await page.setCursor(5, 14);
		await page.pressKeys('F1');
		await page.waitForText('tinker-docs-tooltip', 'int twice(int n)');
		await page.pressKeys('Escape');
		await gone('tinker-docs-tooltip');
		expect(app.consoleErrors()).toEqual([]);
	}, 240_000);
});
