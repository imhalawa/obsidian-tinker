import { spawnSync } from 'node:child_process';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ObsidianApp } from './support/obsidian-app';
import { TinkerPage } from './support/tinker-page';

// These flows run Java, as the plugin's own users do. Without a JDK on the machine they are skipped.
const hasJava = spawnSync('java', ['-version']).status === 0;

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

/** Reads lines until the input ends, so a test can answer as often as it likes. */
const echo = `import java.util.Scanner;

class Main {
    public static void main(String[] args) {
        Scanner in = new Scanner(System.in);
        System.out.print("Name? ");
        System.out.flush();
        while (in.hasNextLine()) {
            System.out.println("got " + in.nextLine());
        }
        System.out.println("done");
    }
}`;

const waiting = `class Main {
    public static void main(String[] args) throws Exception {
        System.out.println("up");
        Thread.sleep(600000);
    }
}`;

const colours = `class Main {
    public static void main(String[] args) {
        System.out.println("\\u001b[31mred\\u001b[0m plain");
        System.out.println("x".repeat(600));
    }
}`;

/** Opens a note with this program, starts it and waits until it asks for input. */
async function startEcho(path: string): Promise<string> {
	const note = '# Keys\n\nSome text above.\n\n' + fence('java', echo) + '\nSome text below.\n';
	await page.openNote(path, note);
	await page.waitForBars(1);
	await page.press('Run');
	await page.waitForStatus('Waiting for input');
	await page.waitForOutput('Name? ');
	return note;
}

describe.skipIf(!hasJava)('typing in the terminal box with real keys', () => {
	it('sends an answer typed in the output box', async () => {
		const note = await startEcho('answer.md');
		await page.focusOutput();
		await page.pressKeys('M', 'o', 'Enter');
		await page.waitForOutput('got Mo');
		await page.shoot('java-typing', 'light');
		await page.shoot('java-typing', 'dark');
		await page.pressKeys('Ctrl+D');
		await page.waitForOutput('done');
		await page.waitForSuccess();
		expect(await page.noteText()).toBe(note);
	});

	it('leaves the note alone while the output box has the focus', async () => {
		const note = await startEcho('keys.md');
		await page.focusOutput();
		await page.pressKeys(
			'a',
			'Backspace',
			'ArrowLeft',
			'ArrowRight',
			'ArrowUp',
			'ArrowDown',
			'Home',
			'End',
			'PageUp',
			'PageDown',
			'Delete',
			'Ctrl+Delete',
			'Ctrl+Backspace',
			'Ctrl+Home',
			'Ctrl+End',
			'Ctrl+A',
			'Ctrl+B',
			'Ctrl+I',
			'Ctrl+K',
			'Ctrl+L',
			'Ctrl+E',
			'Ctrl+[',
			'Ctrl+]',
			'Ctrl+/',
			'Ctrl+Enter',
			'Shift+Enter',
			'Ctrl+Shift+K',
			'Ctrl+Shift+ArrowUp',
			'Ctrl+Shift+ArrowDown',
			'Alt+ArrowUp',
			'Alt+ArrowDown',
			'Ctrl+X',
			'Ctrl+Z',
			'Ctrl+Y',
			'Ctrl+Shift+Z',
			'Enter',
		);
		expect(await page.noteText()).toBe(note);
		expect(await page.focusInTerminal()).toBe(true);
		expect(app.consoleErrors()).toEqual([]);
		await page.pressKeys('Ctrl+D');
		await page.waitForSuccess();
	});

	it('does not delete a paragraph on Ctrl+D, which Obsidian binds to that', async () => {
		const note = await startEcho('ctrl-d.md');
		await page.focusOutput();
		await page.pressKeys('Ctrl+D');
		await page.waitForOutput('done');
		await page.waitForSuccess();
		expect(await page.noteText()).toBe(note);
	});

	it('sends each line of a pasted block', async () => {
		await startEcho('paste.md');
		await page.focusOutput();
		await page.paste('one\ntwo\nthree\n');
		await page.waitForOutput('got three');
		const output = await page.output();
		expect(output).toContain('got one');
		expect(output).toContain('got two');
		await page.pressKeys('Ctrl+D');
		await page.waitForSuccess();
	});

	it('leaves the output box on Escape', async () => {
		await startEcho('escape.md');
		await page.focusOutput();
		expect(await page.focusInTerminal()).toBe(true);
		await page.pressKeys('Escape');
		expect(await page.focusInTerminal()).toBe(false);
		await page.press('Stop');
		await page.waitForStatus('Stopped');
	});

	it('stops the program on Ctrl+C in the output box', async () => {
		await page.openNote('stop.md', fence('java', waiting));
		await page.waitForBars(1);
		await page.press('Run');
		await page.waitForOutput('up');
		await page.focusOutput();
		await page.pressKeys('Ctrl+C');
		await page.waitForStatus('Stopped');
	});
});

describe.skipIf(!hasJava)('colours and long lines in the terminal box', () => {
	it('shows colours, and wraps or scrolls a long line by the setting', async () => {
		await page.openNote('colours.md', fence('java', colours));
		await page.waitForBars(1);
		await page.press('Run');
		await page.waitForSuccess();
		expect(await page.output()).toContain('red plain');
		const red = await page.outputProperty<string>(
			'[...output.querySelectorAll(".tinker-line span")].filter((span) => span.className.includes("tinker-fg")).map((span) => span.textContent).join("|")',
		);
		expect(red).toBe('red');
		await page.shoot('java-colours', 'light');
		await page.shoot('java-colours', 'dark');

		await page.setWrapLines(true);
		expect(
			await page.outputProperty<boolean>('output.classList.contains("tinker-nowrap")'),
		).toBe(false);
		expect(
			await page.outputProperty<boolean>('output.scrollWidth <= output.clientWidth + 1'),
		).toBe(true);

		await page.setWrapLines(false);
		expect(
			await page.outputProperty<boolean>('output.classList.contains("tinker-nowrap")'),
		).toBe(true);
		expect(await page.outputProperty<boolean>('output.scrollWidth > output.clientWidth')).toBe(
			true,
		);
		await page.shoot('java-no-wrap', 'light');
		await page.setWrapLines(true);
	});
});
