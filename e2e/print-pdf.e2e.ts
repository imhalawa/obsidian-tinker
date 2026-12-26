import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ObsidianApp } from './support/obsidian-app';
import { TinkerPage } from './support/tinker-page';

/**
 * Prints the reading view with Electron's own print engine and reads the text back. Obsidian's
 * export window is another path, so it still needs a hand check. Needs `pdftotext`: CI on Linux
 * has it, and the flow is skipped where it is missing.
 */
const pdftotext = spawnSync('pdftotext', ['-v']).error === undefined;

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
	it('prints every code line, wraps the wide one, and leaves out the copy button', async () => {
		await page.openNote('print.md', '# Print\n\n```java\n' + lines.join('\n') + '\n```\n');
		await page.setReadingView(true);
		await page.waitForBars(1);
		mkdirSync('docs/screenshots', { recursive: true });
		const file = 'docs/screenshots/java-reading-print.pdf';
		await app.printToPdf(file);
		const text = spawnSync('pdftotext', ['-layout', file, '-'], { encoding: 'utf8' }).stdout;
		for (const line of ['class Main {', 'void run() {}', 'END']) expect(text).toContain(line);
		expect(text).not.toContain('Copy code');
	});
});
