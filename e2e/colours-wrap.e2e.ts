import { spawnSync } from 'node:child_process';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ObsidianApp, waitFor } from './support/obsidian-app';
import { TinkerPage } from './support/tinker-page';

// These flows run Java source files, which needs a JDK of version 11 or newer. Without one they
// are skipped. In CI they always run, so a missing or broken JDK fails the build.
const javaMajor = () => {
	const probe = spawnSync('java', ['-version'], { encoding: 'utf8' });
	if (probe.status !== 0) return 0;
	const version = /version "(?:1\.)?(\d+)/.exec(probe.stderr);
	return version ? Number(version[1]) : 0;
};
const hasJava = process.env['CI'] !== undefined || javaMajor() >= 11;

let app: ObsidianApp;
let page: TinkerPage;
beforeAll(async () => {
	if (!hasJava) return;
	app = await ObsidianApp.start();
	page = new TinkerPage(app);
	await page.acceptNotice();
});
afterAll(async () => {
	await app?.stop();
});

const fence = (language: string, code: string) => '```' + language + '\n' + code + '\n```\n';

/** One red word, then a line far wider than the box. */
const colours = `class Main {
    public static void main(String[] args) {
        System.out.println("\\u001b[31mred\\u001b[0m plain");
        System.out.println("x".repeat(600));
    }
}`;

/** The setting reaches an open box a moment after it is saved, so wait for the box to follow. */
const waitForNoWrap = (expected: boolean) =>
	waitFor(`the output box to ${expected ? 'stop' : 'start'} wrapping`, async () =>
		(await page.outputProperty<boolean>('output.classList.contains("tinker-nowrap")')) ===
		expected
			? true
			: null,
	);

describe.skipIf(!hasJava)('colours and long lines in the terminal box', () => {
	it('shows colours, and wraps or scrolls a long line by the setting', async () => {
		await page.openNote('colours.md', fence('java', colours));
		await page.waitForBars(1);
		await page.press('Run');
		await page.waitForSuccess();
		expect(await page.output()).toContain('red plain');
		const red = await page.outputProperty<string>(
			'[...output.querySelectorAll(".tinker-line span")].filter((span) => span.className.includes("tinker-fg")).map((span) => span.textContent).join("")',
		);
		expect(red).toBe('red');
		await page.shoot('java-colours', 'light');
		await page.shoot('java-colours', 'dark');

		await page.setWrapLines(true);
		await waitForNoWrap(false);
		expect(
			await page.outputProperty<boolean>('output.scrollWidth <= output.clientWidth + 1'),
		).toBe(true);

		await page.setWrapLines(false);
		await waitForNoWrap(true);
		expect(await page.outputProperty<boolean>('output.scrollWidth > output.clientWidth')).toBe(
			true,
		);
		await page.shoot('java-no-wrap', 'light');
		await page.setWrapLines(true);
		await waitForNoWrap(false);
		expect(
			await page.outputProperty<boolean>('output.scrollWidth <= output.clientWidth + 1'),
		).toBe(true);
	});
});
