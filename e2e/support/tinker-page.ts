import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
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

	/** Waits for a successful finish: the status is "Finished in 0.4 s" and nothing else. */
	async waitForSuccess(bar = 0): Promise<void> {
		await waitFor(
			'a successful finish',
			async () => {
				const text = await this.status(bar);
				const time = text.startsWith('Finished in ')
					? text.slice('Finished in '.length)
					: '';
				return time.endsWith(' s') && !Number.isNaN(Number(time.slice(0, -2)))
					? true
					: null;
			},
			160,
		);
	}

	async waitForStatus(expected: string, bar = 0): Promise<void> {
		await waitFor(
			`status "${expected}"`,
			async () => ((await this.status(bar)).includes(expected) ? true : null),
			160,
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
			160,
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

	/** Saves a screenshot under docs/screenshots in the current theme. */
	async shoot(name: string, theme: 'light' | 'dark'): Promise<void> {
		await this.app.setTheme(theme);
		const path = `docs/screenshots/${name}-${theme}.png`;
		mkdirSync(dirname(path), { recursive: true });
		await this.app.screenshot(path);
	}
}
