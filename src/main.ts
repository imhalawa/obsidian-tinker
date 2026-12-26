import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Extension } from '@codemirror/state';
import { MarkdownView, Notice, Plugin, TFile, type TAbstractFile } from 'obsidian';
import {
	BarDirectory,
	createEditorExtension,
	createReadingViewProcessor,
	type BarDependencies,
} from './features/block-ui';
import { registerBlockCommands, registerJavaCommands } from './features/commands';
import {
	blockCompletion,
	combineSources,
	createDocsExtension,
	createErrorExtension,
	createJavaSource,
	createSignatureExtension,
	wordsSource,
} from './features/editor-help';
import { askFirstRun, createAskOnce } from './features/first-run';
import {
	checkConfiguredJava,
	createJavaEngineHost,
	createJavaHelp,
	type JavaHelp,
} from './features/java-help';
import { findLanguage } from './features/language-map';
import { startRun } from './features/runner';
import { SavedOutputStore } from './features/saved-output';
import { createSessionManager, type SessionManager } from './features/session';
import {
	createSessionRunner,
	endSessionsInside,
	restartJavaSession,
	runsInSession,
	SessionRegistry,
	stopSessionsOnUnload,
} from './features/sessions';
import { parseSettings, type TinkerSettings } from './features/settings';
import { TinkerSettingTab } from './features/settings/settings-tab';
import { holdAppKeys } from './obsidian-adapter/key-scope';
import { editorOf, notePathOf } from './obsidian-adapter/note-path';
import { windowScheduler } from './obsidian-adapter/scheduler';
import { setHoverTooltip } from './obsidian-adapter/tooltip';
import { loadHighlighter } from './obsidian-adapter/highlighter';
import { vaultFolder } from './obsidian-adapter/vault-folder';

/** The folder of the temporary run folders and driver files, for single runs and sessions alike. */
const tempRoot = join(tmpdir(), 'tinker');

export default class TinkerPlugin extends Plugin {
	settings: TinkerSettings = parseSettings(null, process.platform);
	private store = new SavedOutputStore();
	private registry: SessionRegistry | null = null;
	private javaHelp: JavaHelp | null = null;
	private sessions: SessionManager | null = null;
	private readonly directory = new BarDirectory(
		() => this.releaseClosedNotes(false),
		(run) => this.runAfterRedraw(run),
	);
	private readonly editorExtensions: Extension[] = [];
	private bars: BarDependencies | null = null;
	private unloaded = false;
	/** True when saved data could not be read. It is then never overwritten on its own. */
	private dataUnreadable = false;
	private languageSignature = '';
	private readonly settingListeners = new Set<() => void>();
	private readonly askOnce = createAskOnce(
		() => this.settings.noticeAccepted,
		() => askFirstRun(this.app),
		async () => {
			this.settings.noticeAccepted = true;
			// Unread data is never overwritten on its own; the answer then holds for this session only.
			if (!this.dataUnreadable && !this.unloaded) await this.saveAll();
		},
		() => new Notice('Tinker could not save your answer. It will ask again next time.'),
	);

	async onload(): Promise<void> {
		const raw: unknown = await this.loadData().catch(() => {
			this.dataUnreadable = true;
			new Notice(
				'Tinker could not read its saved data. It starts with the defaults and will not save output. Restart Obsidian to try again. Changing a setting replaces the unread data.',
			);
			return null;
		});
		const saved = typeof raw === 'object' && raw !== null ? raw : {};
		this.settings = parseSettings(
			'settings' in saved ? saved.settings : null,
			process.platform,
		);
		this.store = SavedOutputStore.fromData('saved' in saved ? saved.saved : null);
		const sessionRunner = createSessionRunner({
			manager: () => manager,
			scheduler: windowScheduler,
		});
		const manager = createSessionManager({
			languages: () => this.settings.languages,
			workingDirectory: () => vaultFolder(this.app),
			scheduler: windowScheduler,
			listener: sessionRunner.listener,
			tempRoot,
		});
		this.sessions = manager;
		const registry = new SessionRegistry({
			getSettings: () => this.settings,
			tempRoot,
			workingDirectory: () => vaultFolder(this.app),
			store: this.store,
			// After unload the new instance owns the data file; a late write would overwrite it.
			persist: () => {
				if (!this.unloaded && !this.dataUnreadable)
					void this.saveAll().catch(() => this.warnNotSaved());
			},
			openPaths: () => this.openNotePaths(),
			now: () => Date.now(),
			scheduler: windowScheduler,
			start: startRun,
			shared: {
				accepts: (languageKey, code) =>
					runsInSession(languageKey, code, this.settings.shareJavaDefinitions),
				start: sessionRunner.start,
				endSessionsInside: (path) => endSessionsInside(manager, path),
				endIdleSessionsOutside: (open) =>
					void manager.stopIdleOutside(open).catch(() => undefined),
			},
		});
		this.registry = registry;

		const dependencies: BarDependencies = {
			registry,
			directory: this.directory,
			getSettings: () => this.settings,
			setTooltip: setHoverTooltip,
			loadHighlighter,
			onSettingsChange: (listener) => {
				this.settingListeners.add(listener);
				return () => void this.settingListeners.delete(listener);
			},
			holdKeys: () => holdAppKeys(this.app),
			requestRun: (path, index, language, code) =>
				void this.requestRun(registry, path, index, language, code),
		};
		this.bars = dependencies;
		this.languageSignature = this.signature();
		this.editorExtensions.push(createEditorExtension(dependencies));
		this.registerEditorExtension(this.editorExtensions);
		this.registerMarkdownPostProcessor(
			createReadingViewProcessor(dependencies, async (path) => {
				const file = this.app.vault.getAbstractFileByPath(path);
				return file instanceof TFile ? this.app.vault.cachedRead(file) : '';
			}),
		);
		registerBlockCommands(this, {
			registry,
			directory: this.directory,
			getLanguages: () => this.settings.languages,
			requestRun: (path, index, language, code) =>
				dependencies.requestRun(path, index, language, code),
			notify: (message) => void new Notice(message),
			hasJavaSession: (note) =>
				manager.sessions().some((open) => open.note === note && open.language === 'java'),
			restartJavaSession: (note) =>
				void restartJavaSession(manager, note, (message) => void new Notice(message)),
		});
		const javaHelp = this.addJavaHelp();
		// The first source with something to say answers, so words stand in while Java cannot.
		const source = combineSources([createJavaSource(javaHelp), wordsSource]);
		// Reads the languages when asked, so a settings change needs no rebuild.
		this.registerEditorExtension(
			blockCompletion(() => ({ languages: this.settings.languages, source })),
		);
		this.addSettingTab(new TinkerSettingTab(this.app, this));

		this.registerEvent(
			this.app.workspace.on('layout-change', () => this.releaseClosedNotes(true)),
		);
		this.registerEvent(
			this.app.vault.on('rename', (file: TAbstractFile, oldPath: string) =>
				registry.rename(oldPath, file.path),
			),
		);
		this.registerEvent(
			this.app.vault.on('delete', (file: TAbstractFile) => registry.removeNote(file.path)),
		);
	}

	onunload(): void {
		// Save what running programs printed so far before anything is stopped, because the
		// plugin may be loaded again at once and cannot wait for the stopped runs.
		// Nothing is written when there was nothing to keep: an instance that never finished
		// loading, or an idle one, must not overwrite data that another instance may own.
		const stored = this.registry?.snapshotRunning() ?? false;
		if (stored && !this.dataUnreadable) void this.saveAll().catch(() => this.warnNotSaved());
		this.unloaded = true;
		stopSessionsOnUnload(this.registry, this.sessions);
	}

	/** Why there is no editor help for this language, or null. */
	editorHelpStatus(language: string): string | null {
		return language.toLowerCase() === 'java' ? (this.javaHelp?.status() ?? null) : null;
	}

	/**
	 * Underlines errors in Java blocks, shows docs on a name and the signature of a call. Java starts
	 * on the first edit or request in such a block, not before.
	 */
	private addJavaHelp(): JavaHelp {
		const javaHelp = createJavaHelp({
			command: () => findLanguage(this.settings.languages, 'java')?.command,
			check: checkConfiguredJava,
			createHost: (java) =>
				createJavaEngineHost({ java, tempRoot: join(tmpdir(), 'tinker') }),
		});
		this.javaHelp = javaHelp;
		this.register(() => javaHelp.dispose());
		const help = createErrorExtension({
			language: 'java',
			errors: javaHelp,
			notePath: notePathOf,
		});
		this.registerEditorExtension(help.extension);
		// After the errors, so an error stands above the docs of the same name.
		const docs = createDocsExtension({ language: 'java', docs: javaHelp });
		this.registerEditorExtension(docs.extension);
		const signature = createSignatureExtension({
			language: 'java',
			help: javaHelp,
			notePath: notePathOf,
		});
		this.registerEditorExtension(signature.extension);
		registerJavaCommands(this, {
			showDocs: (editor, checking) =>
				docs.showAtCursor((state) => editorOf(state) === editor, checking),
			showSignature: (editor, checking) =>
				signature.showAtCursor((state) => editorOf(state) === editor, checking),
		});
		return javaHelp;
	}

	/**
	 * A redrawn note drops its old bar before the new one is added, in the same pass. Running
	 * after the current work, once for all bars that went, keeps a session the new bar shows.
	 */
	private runAfterRedraw(run: () => void): void {
		queueMicrotask(() => {
			if (!this.unloaded) run();
		});
	}

	/** Stops the programs of notes that are no longer open and lets go of sessions nobody shows. */
	private releaseClosedNotes(stopRunning: boolean): void {
		this.registry?.stopClosedNotes(this.openNotePaths(), stopRunning);
	}

	private openNotePaths(): Set<string> {
		const open = new Set<string>();
		this.app.workspace.iterateAllLeaves((leaf) => {
			if (leaf.view instanceof MarkdownView && leaf.view.file) open.add(leaf.view.file.path);
		});
		return open;
	}

	/** Saves the settings. Redraws the bars only when the languages changed. The line numbers follow the other settings by themselves. */
	async saveSettings(): Promise<void> {
		// A change made by the user on purpose replaces data that could not be read.
		this.dataUnreadable = false;
		await this.saveAll();
		this.settingListeners.forEach((listener) => listener());
		const { bars } = this;
		const signature = this.signature();
		if (!bars || signature === this.languageSignature) return;
		this.languageSignature = signature;
		this.editorExtensions.length = 0;
		this.editorExtensions.push(createEditorExtension(bars));
		this.app.workspace.updateOptions();
	}

	private signature(): string {
		return this.settings.languages.map((entry) => entry.key).join('\n');
	}

	private warnNotSaved(): void {
		new Notice('Tinker could not save its data.');
	}

	/** One write at a time, each reading the data when it runs, so an older write never lands last. */
	private writing: Promise<void> = Promise.resolve();

	private saveAll(): Promise<void> {
		const write = this.writing
			.catch(() => undefined)
			.then(() => this.saveData({ settings: this.settings, saved: this.store.toData() }));
		this.writing = write;
		return write;
	}

	private async requestRun(
		registry: SessionRegistry,
		path: string,
		index: number,
		language: string,
		code: string,
	): Promise<void> {
		if (!findLanguage(this.settings.languages, language)) {
			new Notice(`Tinker has no command for "${language}". Add one in Settings, Tinker.`);
			return;
		}
		if (!(await this.askOnce()) || this.unloaded) return;
		registry.run(path, index, language, code);
	}
}
