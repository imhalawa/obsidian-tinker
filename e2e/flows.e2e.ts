import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ObsidianApp, waitFor } from './support/obsidian-app';
import { TinkerPage } from './support/tinker-page';

let app: ObsidianApp;
let page: TinkerPage;
beforeAll(async () => {
	app = await ObsidianApp.start();
	page = new TinkerPage(app);
	await page.addNodeLanguage();
});
afterAll(async () => {
	await app?.stop();
});

const fence = (language: string, code: string) => '```' + language + '\n' + code + '\n```\n';

describe('flows in the editing view', () => {
	it('runs a block and shows its output and exit code', async () => {
		await page.openNote(
			'hello.md',
			'# Hello\n\n' + fence('node', 'console.log("hello from tinker")'),
		);
		await page.waitForBars(1);
		expect(await page.status()).toBe('Ready');
		await page.shoot('idle', 'light');
		await page.press('Run');
		await page.waitForOutput('hello from tinker');
		await page.waitForStatus('Finished, exit 0');
		await page.shoot('finished', 'light');
		await page.shoot('finished', 'dark');
	});

	it('answers a program that waits for input', async () => {
		await page.openNote(
			'ask.md',
			fence(
				'node',
				'process.stdout.write("name? "); process.stdin.once("data", (d) => { console.log("hi " + d.toString().trim()); process.exit(0); })',
			),
		);
		await page.waitForBars(1);
		await page.press('Run');
		await page.waitForStatus('waiting for input');
		await page.shoot('waiting', 'light');
		await page.type('Mo');
		await page.waitForOutput('hi Mo');
		await page.waitForStatus('Finished, exit 0');
	});

	it('stops an endless loop', async () => {
		await page.openNote('loop.md', fence('node', 'while (true) {}'));
		await page.waitForBars(1);
		await page.press('Run');
		await page.waitForStatus('Running');
		await page.press('Stop');
		await page.waitForStatus('Stopped by you');
	});

	it('shows a compile error as a failed run', async () => {
		await page.openNote('bad.md', fence('node', 'let = ;'));
		await page.waitForBars(1);
		await page.press('Run');
		await page.waitForStatus('Failed, exit 1');
		expect(await page.output()).toContain('SyntaxError');
		await page.shoot('failed', 'light');
	});

	it('explains a missing command', async () => {
		await page.addLanguage({
			key: 'nope',
			command: 'tinker-no-such-command {file}',
			extension: 'x',
		});
		await page.openNote('missing.md', fence('nope', 'x'));
		await page.waitForBars(1);
		await page.press('Run');
		await page.waitForStatus('was not found');
		await page.shoot('missing-command', 'light');
	});

	it('never lets a note change the command', async () => {
		await page.openNote(
			'hostile.md',
			'---\ncommand: rm -rf /\n---\n' +
				fence('node {cmd="touch /tmp/tinker-pwned"} title="x"', 'console.log("safe")'),
		);
		await page.waitForBars(1);
		await page.press('Run');
		await page.waitForStatus('Finished, exit 0');
		expect(await page.output()).toBe('safe');
		expect(await page.fileExists('/tmp/tinker-pwned')).toBe(false);
	});

	it('keeps output when the note is closed and opened again', async () => {
		await page.openNote('again.md', fence('node', 'console.log("remember me")'));
		await page.waitForBars(1);
		await page.press('Run');
		await page.waitForOutput('remember me');
		await page.waitForStatus('Finished, exit 0');
		await page.closeNotes();
		// Turning the plugin off and on drops every session, so the output can only come from the
		// saved data.
		await app.disablePlugin();
		await app.enablePlugin();
		await page.addNodeLanguage();
		await page.openNote('again.md', '');
		await page.waitForBars(1);
		expect(await page.output()).toContain('remember me');
	});

	it('shows the bar and runs in reading view', async () => {
		await page.openNote('reading.md', fence('node', 'console.log("from reading view")'));
		await page.waitForBars(1);
		await page.setReadingView(true);
		await page.waitForBars(1);
		await page.press('Run');
		await page.waitForOutput('from reading view');
		await page.shoot('reading-view', 'light');
		await page.setReadingView(false);
	});

	it('stops a running program when the note is closed', async () => {
		await page.openNote(
			'close.md',
			fence('node', 'console.log(process.pid); setInterval(() => {}, 1000)'),
		);
		await page.waitForBars(1);
		await page.press('Run');
		await page.waitForStatus('Running');
		await waitFor('the process id', async () =>
			/^\d+$/.test((await page.output()).trim()) ? true : null,
		);
		const pid = Number((await page.output()).trim());
		await page.closeNotes();
		await new Promise((resolve) => setTimeout(resolve, 1500));
		expect(await page.processAlive(pid)).toBe(false);
	});

	it('survives turning the plugin off and on with a note open', async () => {
		await page.openNote(
			'toggle.md',
			fence('node', 'console.log(process.pid); setInterval(() => {}, 1000)'),
		);
		await page.waitForBars(1);
		await page.press('Run');
		await page.waitForStatus('Running');
		await waitFor('the process id', async () =>
			/^\d+$/.test((await page.output()).trim()) ? true : null,
		);
		const pid = Number((await page.output()).trim());
		await app.disablePlugin();
		await waitFor('the program to end', async () =>
			(await page.processAlive(pid)) ? null : true,
		);
		await app.enablePlugin();
		await page.addNodeLanguage();
		await page.waitForBars(1);
		expect(await page.status()).not.toContain('Running');
		expect(app.consoleErrors()).toEqual([]);
	});
});
