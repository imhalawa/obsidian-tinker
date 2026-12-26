import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ObsidianApp, waitFor } from './support/obsidian-app';
import { TinkerPage } from './support/tinker-page';

// Needs a JDK 25 or newer on PATH, as Java help itself does.
let app: ObsidianApp;
let page: TinkerPage;
beforeAll(async () => {
	app = await ObsidianApp.start();
	page = new TinkerPage(app);
});
afterEach(async () => {
	await app.hover(0, 0);
	await page.closeNotes();
});
afterAll(async () => {
	await app?.stop();
});

// A class in the first block, used in the two after it. Lines are counted from 0: line 15 is the
// empty line after the statements, and line 21 the empty one inside the second class.
const lines = [
	'# Shelf',
	'',
	'```java',
	'/** Keeps count of the books on it. */',
	'class Shelf {',
	'  int count;',
	'',
	'  /** Puts books on the shelf. */',
	'  int add(int books) { return count += books; }',
	'}',
	'```',
	'',
	'```java',
	'Shelf shelf = new Shelf();',
	'shelf.add(2);',
	'',
	'```',
	'',
	'```java',
	'class Library {',
	'  Shelf first;',
	'  ',
	'}',
	'```',
	'',
];

async function open(name: string): Promise<void> {
	await page.openNote(`${name}.md`, lines.join('\n'));
	await page.waitForBars(3);
}

/**
 * Types `text` and then `last` until the list offers `label`. Java starts with the first typing and
 * gives nothing until it is ready, so `last` is typed again until then.
 */
async function typeUntilOffered(text: string, last: string, label: string): Promise<void> {
	await app.insertText(text);
	await waitFor(
		`Java to offer "${label}"`,
		async () => {
			await app.insertText(last);
			await new Promise((resolve) => setTimeout(resolve, 1000));
			if ((await page.completions()).includes(label)) return true;
			await page.pressKeys('Backspace');
			return null;
		},
		// Each try takes over a second. All of them end before the test times out.
		30,
	);
	await page.waitForCompletion(label);
}

describe('a class of one Java block, used in a later one', () => {
	it('underlines exactly the value of the wrong type', async () => {
		await open('classes-error');
		await page.focusEditor(15);
		await app.insertText('String total = shelf.count;');
		const expected = [{ line: 'String total = shelf.count;', from: 15, text: 'shelf.count' }];
		await waitFor(
			`the underline ${JSON.stringify(expected)}`,
			async () =>
				JSON.stringify(await page.errorPlaces()) === JSON.stringify(expected) ? true : null,
			// Under the test timeout, so a failure shows this message.
			160,
		);
		expect(await page.errorPlaces()).toEqual(expected);
	});

	it('lists the members of the class after a dot', async () => {
		await open('classes-members');
		await page.focusEditor(15);
		await typeUntilOffered('shelf', '.', 'add');
		// The class's own members come first, then those every object has.
		const offered = await page.completions();
		expect(offered.slice(0, 2)).toEqual(['add', 'count']);
		expect(offered).toContain('toString');
		await app.press('Tab');
		expect(await page.line(15)).toBe('shelf.add');
	});

	it('adds the import line when a class that needs one is accepted', async () => {
		await open('classes-import');
		await page.setCursor(21, 2);
		// Run imports java.util by itself, but not java.time.
		await typeUntilOffered('LocalDat', 'e', 'LocalDate');
		await app.press('Tab');
		const expected = [...lines];
		expected[21] = '  LocalDate';
		// The import goes to the top of the block that is being written.
		expected.splice(19, 0, 'import java.time.LocalDate;');
		expect(await page.noteText()).toBe(expected.join('\n'));
	});

	it('shows the doc comment of the method and of the class on hover', async () => {
		await open('classes-hover');
		// The pointer alone starts no Java, so the tests above have started it.
		for (const [word, docs] of [
			['add', 'int add(int books)Puts books on the shelf.'],
			['Shelf', 'class ShelfKeeps count of the books on it.'],
		] as const) {
			await page.hoverWord(word === 'add' ? 'shelf.add(2)' : 'Shelf shelf', word);
			await page.waitForText('tinker-docs-tooltip', docs);
			expect(await page.textOf('tinker-docs-tooltip')).toBe(docs);
			await app.hover(0, 0);
			await waitFor('the docs to close', async () =>
				(await page.textOf('tinker-docs-tooltip')) === null ? true : null,
			);
		}
	});

	it('shows the signature of the method while a call is written', async () => {
		await open('classes-signature');
		await page.focusEditor(15);
		await app.insertText('shelf.add(');
		await page.waitForText('tinker-signature-tooltip', 'int add(int books)');
		expect(await page.textOf('tinker-signature-tooltip')).toBe(
			'int add(int books)Puts books on the shelf.',
		);
		expect(await page.textOf('tinker-active-parameter')).toBe('int books');
		expect(app.consoleErrors()).toEqual([]);
	});
});
