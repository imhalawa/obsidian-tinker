import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { parseKey } from './keys';
import { ObsidianApp, waitFor } from './obsidian-app';

// Only the bars of the note in the most recent tab, so notes in other tabs do not count, and only
// those of the mode on screen: the editor keeps its bars while reading view shows its own.
const BARS =
	'(() => { const view = app.workspace.getMostRecentLeaf().view; const area = view.containerEl.querySelector(view.getMode() === "preview" ? ".markdown-preview-view" : ".cm-editor"); return area ? area.querySelectorAll(".tinker-bar") : []; })()';

/** Helpers that drive Tinker's own elements. They only touch what the plugin created. */
export class TinkerPage {
	constructor(readonly app: ObsidianApp) {}

	/** Adds a language that runs on any machine that has Node, so tests do not need a JDK. */
	async addNodeLanguage(): Promise<void> {
		await this.app.evaluate(`(async () => {
			const plugin = app.plugins.plugins.tinker;
			plugin.settings.noticeAccepted = true;
			plugin.settings.languages.push(${JSON.stringify({ key: 'node', command: `"${process.execPath.replace(/\\/g, '/')}" {file}`, extension: 'js' })});
			await plugin.saveSettings();
			return true;
		})()`);
	}

	async addLanguage(entry: { key: string; command: string; extension: string }): Promise<void> {
		await this.app.evaluate(`(async () => {
			const plugin = app.plugins.plugins.tinker;
			plugin.settings.languages.push(${JSON.stringify(entry)});
			await plugin.saveSettings();
			return true;
		})()`);
	}

	/** Accepts the first-run notice, so a block can run. */
	async acceptNotice(): Promise<void> {
		await this.app.evaluate(`(async () => {
			const plugin = app.plugins.plugins.tinker;
			plugin.settings.noticeAccepted = true;
			await plugin.saveSettings();
			return true;
		})()`);
	}

	pluginLoaded(): Promise<boolean> {
		return this.app.evaluate('!!app.plugins.plugins.tinker');
	}

	languageKeys(): Promise<string[]> {
		return this.app.evaluate('app.plugins.plugins.tinker.settings.languages.map((l) => l.key)');
	}

	commandIds(prefix: string): Promise<string[]> {
		return this.app.evaluate(
			`Object.keys(app.commands.commands).filter((id) => id.startsWith(${JSON.stringify(prefix)}))`,
		);
	}

	/** Runs one of Tinker's commands on the open note, as the command palette does. */
	async runCommand(id: string): Promise<void> {
		const ran = await this.app.evaluate<boolean>(
			`app.commands.executeCommandById(${JSON.stringify(`tinker:${id}`)})`,
		);
		if (!ran) throw new Error(`The command ${id} is not available here.`);
	}

	async closeNotes(): Promise<void> {
		await this.app.evaluate('(app.workspace.detachLeavesOfType("markdown"), true)');
	}

	processAlive(pid: number): Promise<boolean> {
		return this.app.evaluate(
			`(() => { try { process.kill(${pid}, 0); return true; } catch { return false; } })()`,
		);
	}

	fileExists(path: string): Promise<boolean> {
		return this.app.evaluate(`require("fs").existsSync(${JSON.stringify(path)})`);
	}

	/** Creates a note and opens it in the editing view. */
	async openNote(path: string, text: string): Promise<void> {
		await this.app.evaluate(`(async () => {
			const existing = app.vault.getAbstractFileByPath(${JSON.stringify(path)});
			const file = existing ?? await app.vault.create(${JSON.stringify(path)}, ${JSON.stringify(text)});
			const leaf = app.workspace.getLeaf(true);
			await leaf.openFile(file);
			app.workspace.setActiveLeaf(leaf, { focus: true });
			return true;
		})()`);
	}

	/** Opens an existing note in the tab that is on screen, as following a link does. */
	async openInSameTab(path: string): Promise<void> {
		await this.app.evaluate(`(async () => {
			const leaf = app.workspace.getMostRecentLeaf();
			await leaf.openFile(app.vault.getAbstractFileByPath(${JSON.stringify(path)}));
			app.workspace.setActiveLeaf(leaf, { focus: true });
			return true;
		})()`);
	}

	/** Puts the cursor in the editor of the note on screen. Lines and columns start at 0. */
	async setCursor(line: number, ch: number): Promise<void> {
		await this.app.evaluate(`(() => {
			const editor = app.workspace.getMostRecentLeaf().view.editor;
			editor.focus();
			editor.setCursor({ line: ${line}, ch: ${ch} });
			return true;
		})()`);
	}

	line(line: number): Promise<string> {
		return this.app.evaluate(`app.workspace.getMostRecentLeaf().view.editor.getLine(${line})`);
	}

	/** The labels in the completion popup; empty when there is no popup. */
	completions(): Promise<string[]> {
		return this.app.evaluate(
			'[...activeDocument.querySelectorAll(".cm-tooltip-autocomplete .cm-completionLabel")].map((l) => l.textContent)',
		);
	}

	/** The names of the sources shown above the completions. */
	completionSources(): Promise<string[]> {
		return this.app.evaluate(
			'[...activeDocument.querySelectorAll(".cm-tooltip-autocomplete completion-section")].map((s) => s.textContent)',
		);
	}

	async waitForCompletion(label: string): Promise<void> {
		await waitFor(`the completion "${label}"`, async () =>
			(await this.completions()).includes(label) ? true : null,
		);
		// The popup ignores accept keys for a moment after it opens.
		await new Promise((resolve) => setTimeout(resolve, 200));
	}

	async setReadingView(reading: boolean): Promise<void> {
		await this.app.evaluate(`(async () => {
			const leaf = app.workspace.getMostRecentLeaf();
			const state = leaf.getViewState();
			state.state.mode = ${reading ? '"preview"' : '"source"'};
			await leaf.setViewState(state);
			return true;
		})()`);
	}

	async waitForBars(count: number): Promise<void> {
		try {
			await waitFor(`${count} run bar(s)`, async () =>
				(await this.app.evaluate<number>(`${BARS}.length`)) === count ? true : null,
			);
		} catch (error) {
			throw new Error(`${String(error)}\n${await this.describeView()}`, { cause: error });
		}
	}

	/** What the view shows, for a failure message. */
	private async describeView(): Promise<string> {
		const view = await this.app
			.evaluate<string>(
				`(() => {
					const leaf = app.workspace.getMostRecentLeaf();
					const view = leaf.view;
					const shown = view.containerEl.querySelector(view.getMode() === "preview" ? ".markdown-preview-view" : ".cm-editor") ?? view.containerEl;
					return JSON.stringify({
						mode: view.getMode?.(),
						file: view.file?.path,
						bars: ${BARS}.length,
						html: shown.innerHTML.slice(0, 800),
					});
				})()`,
			)
			.catch((error: unknown) => `view unavailable: ${String(error)}`);
		return `View: ${view}\nConsole errors: ${JSON.stringify(this.app.consoleErrors())}`;
	}

	/** Clicks the button with this name in the nth bar. */
	async press(label: string, bar = 0): Promise<void> {
		await this.app.evaluate(`(() => {
			const bars = ${BARS};
			const button = [...bars[${bar}].querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === ${JSON.stringify(label)} && !b.hidden);
			if (!button) throw new Error("No visible button " + ${JSON.stringify(label)});
			button.click();
			return true;
		})()`);
	}

	async status(bar = 0): Promise<string> {
		return this.app.evaluate<string>(
			`${BARS}[${bar}].querySelector("[role=status]").textContent`,
		);
	}

	/**
	 * Waits for a successful finish and nothing else. A run on its own says "Finished in 0.4 s".
	 * A Java run in the session of its note says "Finished [3] · 0.4 s", with its count in the session.
	 * The first run of a session also starts Java, which takes a second or two more, so the wait is long.
	 */
	async waitForSuccess(bar = 0): Promise<void> {
		await waitFor(
			'a successful finish',
			async () =>
				/^Finished (?:in|\[\d+\] ·) \d+(?:\.\d+)? s$/.test(await this.status(bar))
					? true
					: null,
			240,
		);
	}

	async waitForStatus(expected: string, bar = 0): Promise<void> {
		await waitFor(
			`status "${expected}"`,
			async () => ((await this.status(bar)).includes(expected) ? true : null),
			240,
		);
	}

	async output(bar = 0): Promise<string> {
		return this.app.evaluate<string>(
			`(() => { const log = ${BARS}[${bar}].querySelector(".tinker-output"); return log ? [...log.querySelectorAll(".tinker-line")].map((l) => l.textContent).join("\\n") : ""; })()`,
		);
	}

	async waitForOutput(text: string, bar = 0): Promise<void> {
		await waitFor(
			`output "${text}"`,
			async () => ((await this.output(bar)).includes(text) ? true : null),
			240,
		);
	}

	async type(line: string, bar = 0): Promise<void> {
		await this.app.evaluate(`(() => {
			const field = ${BARS}[${bar}].querySelector("textarea.tinker-capture");
			field.value = ${JSON.stringify(line)};
			field.dispatchEvent(new Event("input", { bubbles: true }));
			field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
			return true;
		})()`);
	}

	/** Puts the keyboard focus in the output box of the nth bar, and fails when it did not stay there. */
	async focusOutput(bar = 0): Promise<void> {
		const focused = await this.app.evaluate<boolean>(`(() => {
			const output = ${BARS}[${bar}].querySelector(".tinker-output");
			output.focus();
			return activeDocument.activeElement === output;
		})()`);
		if (!focused) throw new Error('The output box did not take the keyboard focus.');
	}

	/** Puts the cursor in the editor, at the start of this line (counted from 0), with the focus there. */
	async focusEditor(line: number): Promise<void> {
		await this.app.evaluate(`(() => {
			const editor = app.workspace.getMostRecentLeaf().view.editor;
			editor.focus();
			editor.setCursor({ line: ${line}, ch: 0 });
			return true;
		})()`);
	}

	/** True when the keyboard focus is inside a terminal box. */
	focusInTerminal(): Promise<boolean> {
		return this.app.evaluate(
			'!!activeDocument.activeElement && !!activeDocument.activeElement.closest(".tinker-terminal")',
		);
	}

	/** The text of the note in the editing view, as the editor holds it. */
	noteText(): Promise<string> {
		return this.app.evaluate('app.workspace.getMostRecentLeaf().view.editor.getValue()');
	}

	/** Presses real keys one after the other, such as `a`, `Enter` or `Ctrl+Shift+K`. */
	async pressKeys(...specs: string[]): Promise<void> {
		for (const spec of specs) {
			const press = parseKey(spec);
			await this.app.key(press.key, press.code, press.keyCode, press.text, press.modifiers);
		}
	}

	/** Sends a paste event with this text to the focused output box, as a real paste would. */
	async paste(text: string): Promise<void> {
		await this.app.evaluate(`(() => {
			const target = activeDocument.activeElement;
			// A synthetic paste does not type into a text field, so only the output box can take it.
			if (!target || !target.classList.contains("tinker-output")) throw new Error("Focus the output box before pasting.");
			const data = new DataTransfer();
			data.setData("text/plain", ${JSON.stringify(text)});
			target.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
			return true;
		})()`);
	}

	/** Turns line wrapping on or off in the plugin's settings, as the settings tab does. */
	async setWrapLines(wrap: boolean): Promise<void> {
		await this.app.evaluate(`(async () => {
			const plugin = app.plugins.plugins.tinker;
			plugin.settings.wrapLines = ${wrap};
			await plugin.saveSettings();
			return true;
		})()`);
	}

	/** Opens Obsidian's settings on the Tinker tab. The settings may open in their own window. */
	async openSettingsTab(): Promise<void> {
		await this.app.evaluate(`(() => {
			app.setting.open();
			app.setting.openTabById('tinker');
			return true;
		})()`);
	}

	async closeSettings(): Promise<void> {
		await this.app.evaluate('(app.setting.close(), true)');
	}

	/** The names of the rows in the open Tinker settings tab, read in the window that holds it. */
	settingsRowNames(): Promise<string[]> {
		return this.app.evaluate(
			`[...app.setting.activeTab.containerEl.querySelectorAll('.setting-item-name')].map((name) => name.textContent)`,
		);
	}

	/** Whether long lines wrap, as saved in the plugin's settings. */
	wrapLines(): Promise<boolean> {
		return this.app.evaluate('app.plugins.plugins.tinker.settings.wrapLines');
	}

	/** Clicks the switch of the settings row with this name, as a person would. */
	async clickSettingsToggle(name: string): Promise<void> {
		await this.app.evaluate(`(() => {
			const rows = [...app.setting.activeTab.containerEl.querySelectorAll('.setting-item')];
			const row = rows.find((item) => item.querySelector('.setting-item-name')?.textContent === ${JSON.stringify(name)});
			const toggle = row?.querySelector('.checkbox-container');
			if (!toggle) throw new Error('No switch for ' + ${JSON.stringify(name)});
			toggle.click();
			return true;
		})()`);
	}

	/** Runs a script in the nth output box and returns what it gives back. */
	outputProperty<T>(expression: string, bar = 0): Promise<T> {
		return this.app.evaluate<T>(
			`(() => { const output = ${BARS}[${bar}].querySelector(".tinker-output"); return ${expression}; })()`,
		);
	}

	/** Turns line numbers on or off in the plugin's settings, as the settings tab does. */
	async setLineNumbers(show: boolean): Promise<void> {
		await this.app.evaluate(`(async () => {
			const plugin = app.plugins.plugins.tinker;
			plugin.settings.showLineNumbers = ${show};
			await plugin.saveSettings();
			return true;
		})()`);
	}

	/**
	 * Runs a script on the note on screen and returns what it gives back. `area` is the editor
	 * in editing view and the rendered note in reading view.
	 */
	inView<T>(expression: string): Promise<T> {
		return this.app.evaluate<T>(
			`(() => { const view = app.workspace.getMostRecentLeaf().view; const area = view.containerEl.querySelector(view.getMode() === "preview" ? ".markdown-preview-view" : ".cm-editor"); return ${expression}; })()`,
		);
	}

	/** The underlined texts of the note on screen. */
	errorTexts(): Promise<string[]> {
		return this.inView('[...area.querySelectorAll(".tinker-error")].map((e) => e.textContent)');
	}

	/** Each underline: the line it is on, the column it starts at and the text under it. */
	errorPlaces(): Promise<{ line: string; from: number; text: string }[]> {
		return this.inView(`[...area.querySelectorAll(".tinker-error")].map((mark) => {
			const line = mark.closest(".cm-line");
			const before = activeDocument.createRange();
			before.setStart(line, 0);
			before.setEndBefore(mark);
			return { line: line.textContent, from: before.toString().length, text: mark.textContent };
		})`);
	}

	/** Rests the pointer on the first underline and returns what the tooltip says. */
	async hoverError(): Promise<string> {
		const point = await this.inView<{ x: number; y: number }>(
			'(() => { const box = area.querySelector(".tinker-error").getBoundingClientRect(); return { x: box.x + box.width / 2, y: box.y + box.height / 2 }; })()',
		);
		// Away first: the tooltip comes when the pointer moves onto the text.
		await this.app.hover(0, 0);
		await this.app.hover(point.x, point.y);
		return waitFor('the error message', () =>
			this.app.evaluate<string | null>(
				'activeDocument.querySelector(".tinker-error-tooltip")?.textContent ?? null',
			),
		);
	}

	/** What Java help looks like now, for a failure message. */
	async describeJava(line: number, offered: string[]): Promise<string> {
		const status = await this.app.evaluate<string | null>(
			'app.plugins.plugins.tinker.editorHelpStatus("java")',
		);
		return JSON.stringify({
			line: await this.line(line),
			offered,
			status,
			helpers: await this.javaHelperFolders(),
			consoleErrors: this.app.consoleErrors(),
		});
	}

	/** Writes a whole line of the note, as the editor. Lines start at 0. */
	async setLine(line: number, text: string): Promise<void> {
		await this.app.evaluate(
			`(app.workspace.getMostRecentLeaf().view.editor.setLine(${line}, ${JSON.stringify(text)}), true)`,
		);
	}

	/** What the first element with this class says, or null when there is none. */
	textOf(className: string): Promise<string | null> {
		return this.app.evaluate(
			`activeDocument.querySelector(${JSON.stringify(`.${className}`)})?.textContent ?? null`,
		);
	}

	/** Waits until the first element with this class says this, and gives all it says. */
	waitForText(className: string, part: string): Promise<string> {
		return waitFor(`"${part}" in .${className}`, async () => {
			const text = await this.textOf(className);
			return text?.includes(part) ? text : null;
		});
	}

	/** Rests the pointer on a word of the first line on screen that holds this text. */
	async hoverWord(lineText: string, word: string): Promise<void> {
		const point = await this.inView<{ x: number; y: number }>(
			`(() => {
				const line = [...area.querySelectorAll(".cm-line")].find((one) => one.textContent.includes(${JSON.stringify(lineText)}));
				const walker = activeDocument.createTreeWalker(line, NodeFilter.SHOW_TEXT);
				for (let node = walker.nextNode(); node; node = walker.nextNode()) {
					const at = node.data.indexOf(${JSON.stringify(word)});
					if (at < 0) continue;
					const range = activeDocument.createRange();
					range.setStart(node, at);
					range.setEnd(node, at + ${word.length});
					const box = range.getBoundingClientRect();
					return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
				}
				throw new Error("No word " + ${JSON.stringify(word)});
			})()`,
		);
		// Away first: the tooltip comes when the pointer moves onto the text.
		await this.app.hover(0, 0);
		await this.app.hover(point.x, point.y);
	}

	/** The temporary folders of the Java helpers that run now. */
	javaHelperFolders(): Promise<string[]> {
		return this.app.evaluate(`(() => {
			const fs = require("fs");
			const root = require("path").join(require("os").tmpdir(), "tinker");
			if (!fs.existsSync(root)) return [];
			return fs.readdirSync(root).filter((name) => name.startsWith("tinker-java-help-"));
		})()`);
	}

	async setCommand(key: string, command: string): Promise<void> {
		await this.app.evaluate(`(async () => {
			const plugin = app.plugins.plugins.tinker;
			plugin.settings.languages.find((entry) => entry.key === ${JSON.stringify(key)}).command = ${JSON.stringify(command)};
			await plugin.saveSettings();
			return true;
		})()`);
	}

	/** Everything written on the open settings tab. */
	settingsText(): Promise<string> {
		return this.app.evaluate('app.setting.activeTab.containerEl.textContent');
	}

	/** Saves a screenshot under docs/screenshots in the current theme. */
	async shoot(name: string, theme: 'light' | 'dark'): Promise<void> {
		await this.app.setTheme(theme);
		const path = `docs/screenshots/${name}-${theme}.png`;
		mkdirSync(dirname(path), { recursive: true });
		await this.app.screenshot(path);
	}
}
