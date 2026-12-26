import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ObsidianApp, waitFor } from './support/obsidian-app';
import { TinkerPage } from './support/tinker-page';

/**
 * Prints the reading view with Electron's own print engine and reads the text back. Obsidian's
 * export window is another path, so it still needs a hand check. Needs `pdftotext`: CI on Linux
 * has it, and the flow is skipped where it is missing.
 */
// On Linux CI the tool must exist, so a lost package fails the build instead of skipping the flow.
// The Windows job has no poppler, so the flow is skipped there.
const pdftotext =
	(process.env['CI'] !== undefined && process.platform === 'linux') ||
	spawnSync('pdftotext', ['-v']).error === undefined;

let app: ObsidianApp;
let page: TinkerPage;
beforeAll(async () => {
	if (!pdftotext) return;
	app = await ObsidianApp.start();
	page = new TinkerPage(app);
	await page.acceptNotice();
});
afterAll(async () => {
	await app?.stop();
});

const wide = `// ${Array.from({ length: 40 }, () => 'wide').join(' ')} END`;
const lines = ['class Main {', wide, '    void run() {}', '}'];

describe.skipIf(!pdftotext)('the reading view cell in a PDF', () => {
	it('prints the whole note and wraps the wide code line', async () => {
		await page.openNote('print.md', '# Print\n\n```java\n' + lines.join('\n') + '\n```\n');
		await page.setReadingView(true);
		await page.waitForBars(1);
		// On screen the line scrolls sideways, so only the print rules can wrap it in the PDF.
		await page.setWrapLines(false);
		await waitFor('the code to stop wrapping on screen', async () =>
			(await page.inView<boolean>(
				'area.querySelector(".tinker-code.tinker-nowrap") !== null',
			))
				? true
				: null,
		);
		// Obsidian prints only a `.print` container and hides the app, as its own export does. This
		// copies the rendered note into one, so the plugin's print rules apply to what is printed.
		await page.inView<boolean>(
			`(() => { const print = document.body.createDiv({ cls: 'print' }); const copy = area.cloneNode(true); copy.classList.add('markdown-rendered'); print.append(copy); return true; })()`,
		);
		mkdirSync('docs/screenshots', { recursive: true });
		const file = 'docs/screenshots/java-reading-print.pdf';
		await app.printToPdf(file);
		const text = spawnSync('pdftotext', ['-layout', file, '-'], { encoding: 'utf8' }).stdout;
		for (const line of ['Print', 'class Main {', 'void run() {}', 'END'])
			expect(text, `PDF text: ${JSON.stringify(text)}`).toContain(line);
		// Every word of the wide line is there, and it wrapped: its end is not on its first text line.
		expect(text.match(/\bwide\b/g)).toHaveLength(40);
		const first = text.split('\n').find((row) => row.includes('wide'));
		expect(first).toBeDefined();
		expect(first).not.toContain('END');
	});
});
