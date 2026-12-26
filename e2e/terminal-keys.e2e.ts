import { spawnSync } from 'node:child_process';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ObsidianApp } from './support/obsidian-app';
import { TinkerPage } from './support/tinker-page';

// These flows run Java source files, as the plugin's own users do, which needs a JDK of version 11
// or newer. Without one on the machine they are skipped. In CI they always run, so a missing or
// broken JDK fails the build.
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
afterEach(async () => {
	// A failed test must not leave its program running for the next one.
	await page?.press('Stop').catch(() => undefined);
});
afterAll(async () => {
	await app?.stop();
});

const fence = (language: string, code: string) => '```' + language + '\n' + code + '\n```\n';

/**
 * What a Java block says after Stop. Java blocks run in the session of their note, and Stop ends
 * the whole session, so the block does not say "Stopped" but that the variables are gone.
 */
const sessionEnded = 'Session ended. Variables are lost.';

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
		await page.pressKeys('Shift+M', 'o', 'Enter');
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
		// Keys that do not move the focus: after each one the note must be as it was, and the
		// focus must still be in the box, so an edit that a later key undoes cannot hide.
		const keep = [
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
			'Ctrl+Shift+K',
			'Ctrl+Shift+ArrowUp',
			'Ctrl+Shift+ArrowDown',
			'Alt+ArrowUp',
			'Alt+ArrowDown',
			'Ctrl+X',
			'Ctrl+Z',
			'Ctrl+Y',
			'Ctrl+Shift+Z',
		];
		for (const key of keep) {
			await page.pressKeys(key);
			expect(await page.noteText(), `after ${key}`).toBe(note);
			expect(await page.focusInTerminal(), `after ${key}`).toBe(true);
		}
		// Typing moves the focus into the input field, so these come last.
		await page.pressKeys('a', 'Backspace', 'Enter', 'Shift+Enter');
		expect(await page.noteText()).toBe(note);
		expect(await page.focusInTerminal()).toBe(true);
		expect(app.consoleErrors()).toEqual([]);
		await page.pressKeys('Ctrl+D');
		await page.waitForSuccess();
	});

	it('does change the note on Ctrl+D when the editor has the focus', async () => {
		// The control for the tests around it: the same key reaches Obsidian and edits the note.
		const note = await startEcho('control.md');
		await page.focusEditor(2);
		await page.pressKeys('Ctrl+D');
		expect(await page.noteText()).not.toBe(note);
		await page.press('Stop');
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
		expect(output.indexOf('got one')).toBeGreaterThan(-1);
		expect(output.indexOf('got two')).toBeGreaterThan(output.indexOf('got one'));
		expect(output.indexOf('got three')).toBeGreaterThan(output.indexOf('got two'));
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
		await page.waitForStatus(sessionEnded);
	});

	it('interrupts the program on Ctrl+C in the output box and keeps the session', async () => {
		await page.openNote('stop.md', fence('java', waiting));
		await page.waitForBars(1);
		await page.press('Run');
		await page.waitForOutput('up');
		await page.focusOutput();
		await page.pressKeys('Ctrl+C');
		await page.waitForStatus('Failed · exit 1');
	});
});
