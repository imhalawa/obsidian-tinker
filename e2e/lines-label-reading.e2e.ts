import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ObsidianApp, waitFor } from './support/obsidian-app';
import { hasJava } from './support/java';
import { TinkerPage } from './support/tinker-page';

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

const longComment = `    // ${Array.from({ length: 30 }, () => 'wrapped').join(' ')}`;
/** A Java class of 31 lines, one of them far wider than the editor. */
const lines = [
	'class Main {',
	'    public static void main(String[] args) {',
	longComment,
	...Array.from({ length: 25 }, (_, index) => `        System.out.println("line ${index + 1}");`),
	'    }',
	'}',
];
const program = lines.join('\n');

const wait = (description: string, check: () => Promise<boolean>) =>
	waitFor(description, async () => ((await check()) ? true : null));

describe.skipIf(!hasJava)('line numbers, label and wrapping while editing', () => {
	it('numbers each line once and keeps copied code free of numbers', async () => {
		await page.openNote('numbers.md', '# Numbers\n\n' + fence('java', program) + '\nAfter.\n');
		await page.waitForBars(1);
		expect(
			await page.inView<string>('area.querySelector(".tinker-language")?.textContent'),
		).toBe('java');
		const numbers = () =>
			page.inView<string[]>(
				'[...area.querySelectorAll(".cm-line[data-tinker-line]")].map((line) => line.getAttribute("data-tinker-line"))',
			);
		expect(await numbers()).toEqual(lines.map((_, index) => String(index + 1)));

		// The wrapped line is one line with one number, and is taller than a normal one.
		const heights = await page.inView<number[]>(
			'[...area.querySelectorAll(".cm-line[data-tinker-line]")].map((line) => line.getBoundingClientRect().height)',
		);
		const normal = heights[1] ?? 0;
		expect(heights[2] ?? 0).toBeGreaterThan(normal * 1.5);
		// Lines follow each other with no gap, so the numbers stay aligned with their lines.
		const gaps = await page.inView<number[]>(
			'(() => { const tops = [...area.querySelectorAll(".cm-line[data-tinker-line]")].map((line) => line.getBoundingClientRect()); return tops.slice(1).map((box, index) => Math.round(box.top - tops[index].bottom)); })()',
		);
		expect(gaps.every((gap) => Math.abs(gap) <= 1)).toBe(true);

		// Copying the code gives the code only.
		const copied = await page.inView<string>(
			'(() => { const rows = [...area.querySelectorAll(".cm-line[data-tinker-line]")]; const range = document.createRange(); range.setStartBefore(rows[0]); range.setEndAfter(rows[rows.length - 1]); const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range); const text = selection.toString(); selection.removeAllRanges(); return text; })()',
		);
		expect(copied.replaceAll('\r', '').trimEnd()).toBe(program);
		await page.shoot('java-lines-editing', 'light');
		await page.shoot('java-lines-editing', 'dark');
	});

	it('keeps run bars and output when the settings change', async () => {
		await page.openNote(
			'settings.md',
			'# Settings\n\n' + fence('java', program) + '\nAfter.\n',
		);
		await page.waitForBars(1);
		const numbers = () =>
			page.inView<string[]>(
				'[...area.querySelectorAll(".cm-line[data-tinker-line]")].map((line) => line.getAttribute("data-tinker-line"))',
			);
		// Run once, so output exists to survive the settings changes.
		await page.press('Run');
		await page.waitForSuccess();
		const output = await page.output();
		expect(output).toContain('line 25');

		await page.setLineNumbers(false);
		await wait('the numbers to go', async () => (await numbers()).length === 0);
		await page.waitForBars(1);
		expect(await page.output()).toBe(output);

		await page.setLineNumbers(true);
		await wait('the numbers to return', async () => (await numbers()).length === lines.length);

		await page.setWrapLines(false);
		await wait('the code lines to stop wrapping', async () =>
			page.inView<boolean>(
				'[...area.querySelectorAll(".cm-line[data-tinker-line]")].every((line) => line.classList.contains("tinker-code-nowrap"))',
			),
		);
		const single = await page.inView<number[]>(
			'[...area.querySelectorAll(".cm-line[data-tinker-line]")].map((line) => line.getBoundingClientRect().height)',
		);
		expect(single[2]).toBeLessThanOrEqual((single[1] ?? 0) + 1);
		await page.waitForBars(1);
		expect(await page.output()).toBe(output);
		await page.shoot('java-lines-no-wrap', 'light');

		await page.setWrapLines(true);
		await wait('the long line to wrap again', async () =>
			page.inView<boolean>(
				'(() => { const rows = [...area.querySelectorAll(".cm-line[data-tinker-line]")]; return rows[2].getBoundingClientRect().height > rows[1].getBoundingClientRect().height * 1.5; })()',
			),
		);
	});
});

describe.skipIf(!hasJava)('the cell in reading view', () => {
	it('shows numbers, label and Run, runs Java, and leaves other blocks alone', async () => {
		const note =
			'# Reading\n\n' +
			fence('java', program) +
			'\n' +
			fence('text', 'plain words\nsecond line');
		await page.openNote('reading.md', note);
		await page.waitForBars(1);
		await page.setReadingView(true);
		await page.waitForBars(1);
		await wait('the cell', async () =>
			page.inView<boolean>('area.querySelector(".tinker-cell .tinker-numbered") !== null'),
		);
		expect(
			await page.inView<string>(
				'area.querySelector(".tinker-cell .tinker-language")?.textContent',
			),
		).toBe('java');
		// One row for each line, and the numbers are not part of the text.
		expect(
			await page.inView<string[]>(
				'[...area.querySelectorAll(".tinker-cell .tinker-row")].map((row) => row.textContent)',
			),
		).toEqual(lines);
		// The block Tinker cannot run keeps Obsidian's own box.
		expect(await page.inView<number>('area.querySelectorAll(".tinker-cell").length')).toBe(1);
		expect(
			await page.inView<string>(
				'area.querySelector("pre:not(.tinker-cell pre)")?.textContent ?? ""',
			),
		).toContain('plain words');
		expect(await page.inView<number>('area.querySelectorAll(".tinker-copy").length')).toBe(1);
		await page.shoot('java-reading-cell', 'light');
		await page.shoot('java-reading-cell', 'dark');

		await page.press('Run');
		await page.waitForSuccess();
		expect(await page.output()).toContain('line 25');

		await page.setLineNumbers(false);
		await wait('the numbers to go', async () =>
			page.inView<boolean>('area.querySelector(".tinker-cell .tinker-numbered") === null'),
		);
		await page.setLineNumbers(true);
		await wait('the numbers to return', async () =>
			page.inView<boolean>('area.querySelector(".tinker-cell .tinker-numbered") !== null'),
		);
	});

	it("keeps Obsidian's own box, with the bar under it, when a block is too long for a cell", async () => {
		const long = Array.from({ length: 2100 }, (_, index) => `// ${index}`).join('\n');
		await page.openNote('long.md', fence('java', long));
		// The bar sits after the 2,100 lines, out of reach of the editor, so go straight to reading view.
		await page.setReadingView(true);
		await page.waitForBars(1);
		expect(await page.inView<number>('area.querySelectorAll(".tinker-cell").length')).toBe(0);
		const kept = await page.inView<string>('area.querySelector("pre")?.textContent ?? ""');
		expect(kept).toContain('// 0');
		expect(kept).toContain('// 2099');
		expect(await page.inView<number>('area.querySelectorAll(".tinker-numbered").length')).toBe(
			0,
		);
		expect(
			await page.inView<boolean>(
				'area.querySelector("pre").nextElementSibling?.classList.contains("tinker-bar") ?? false',
			),
		).toBe(true);
	});
});
