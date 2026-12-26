import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ObsidianApp } from './support/obsidian-app';
import { TinkerPage } from './support/tinker-page';

let app: ObsidianApp;
let page: TinkerPage;
beforeAll(async () => {
	app = await ObsidianApp.start();
	page = new TinkerPage(app);
});
afterEach(async () => {
	await page.closeNotes();
});
afterAll(async () => {
	await app?.stop();
});

// Line 4 is the empty line inside the block, line 7 the empty line after it.
const note = '# Java\n\n```java\nint counter = 0;\n\n```\n\n';

describe('code completion', () => {
	it('shows the popup while typing in a java block and accepts with Tab', async () => {
		await page.openNote('complete-tab.md', note);
		await page.waitForBars(1);
		await page.setCursor(4, 0);
		await app.insertText('cou');
		await page.waitForCompletion('counter');
		await page.shoot('completion', 'light');
		await page.shoot('completion', 'dark');
		await page.waitForCompletion('counter');
		await app.press('Tab');
		expect(await page.line(4)).toBe('counter');
	});

	it('inserts a newline on Enter while the popup is open', async () => {
		await page.openNote('complete-enter.md', note);
		await page.waitForBars(1);
		await page.setCursor(4, 0);
		await app.insertText('cou');
		await page.waitForCompletion('counter');
		await app.press('Enter');
		expect(await page.line(4)).toBe('cou');
		expect(await page.line(5)).toBe('');
		expect(await page.line(6)).toBe('```');
		expect(await page.completions()).toEqual([]);
	});

	it('shows no completion outside code blocks', async () => {
		await page.openNote('complete-prose.md', note);
		await page.waitForBars(1);
		await page.setCursor(7, 0);
		await app.insertText('cou');
		// Nothing to wait for, so give a popup the time it would need to open.
		await new Promise((resolve) => setTimeout(resolve, 1000));
		expect(await page.line(7)).toBe('cou');
		expect(await page.completions()).toEqual([]);
	});
});
