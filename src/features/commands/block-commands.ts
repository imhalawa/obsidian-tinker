import type { Editor, MarkdownFileInfo, MarkdownView, Plugin } from 'obsidian';
import { fenceAtLine, findFences } from '../blocks';
import type { BarDirectory } from '../block-ui';
import { findLanguage, type LanguageEntry } from '../language-map';
import type { SessionRegistry } from '../sessions';

export interface CommandDependencies {
	registry: SessionRegistry;
	directory: BarDirectory;
	getLanguages(): LanguageEntry[];
	requestRun(path: string, index: number, language: string, code: string): void;
	/** Tells the user something short, such as a Notice. */
	notify(message: string): void;
}

interface Target {
	path: string;
	index: number;
	language: string;
	code: string;
}

function targetAt(
	editor: Editor,
	context: MarkdownView | MarkdownFileInfo,
	languages: LanguageEntry[] | null,
): Target | null {
	const path = context.file?.path;
	if (!path) return null;
	const found = fenceAtLine(findFences(editor.getValue()), editor.getCursor().line);
	if (!found || (languages && !findLanguage(languages, found.fence.language))) return null;
	return { path, index: found.index, language: found.fence.language, code: found.fence.body };
}

/** Commands for the block under the cursor. No default hotkeys: the user binds keys in Obsidian. */
export function registerBlockCommands(plugin: Plugin, dependencies: CommandDependencies): void {
	const add = (id: string, name: string, act: (target: Target) => void, anyLanguage = false) => {
		plugin.addCommand({
			id,
			name,
			editorCheckCallback: (checking, editor, context) => {
				const languages = anyLanguage ? null : dependencies.getLanguages();
				const target = targetAt(editor, context, languages);
				if (!target) return false;
				if (!checking) act(target);
				return true;
			},
		});
	};
	add('run-block', 'Run block at cursor', (target) =>
		dependencies.requestRun(target.path, target.index, target.language, target.code),
	);
	add(
		'stop-block',
		'Stop block at cursor',
		(target) => dependencies.registry.stop(target.path, target.index),
		true,
	);
	add('clear-block', 'Clear output of block at cursor', (target) =>
		dependencies.registry.clear(target.path, target.index),
	);
	add('focus-output', 'Focus output of block at cursor', (target) => {
		if (!dependencies.directory.focusOutput(target.path, target.index))
			dependencies.notify('This block has no output to focus yet.');
	});
	plugin.addCommand({
		id: 'stop-all',
		name: 'Stop all running blocks',
		callback: () => dependencies.registry.stopAll(),
	});
}

export interface JavaCommandDependencies {
	/** Shows the docs of the name at the cursor. False when there is none; `checking` only asks. */
	showDocs(editor: Editor, checking: boolean): boolean;
	/** The same for the signature of the call around the cursor. */
	showSignature(editor: Editor, checking: boolean): boolean;
}

/** Commands for Java editor help. No default hotkeys either. */
export function registerJavaCommands(plugin: Plugin, dependencies: JavaCommandDependencies): void {
	const add = (id: string, name: string, show: JavaCommandDependencies['showDocs']) => {
		plugin.addCommand({
			id,
			name,
			editorCheckCallback: (checking, editor) => show(editor, checking),
		});
	};
	add('show-java-docs', 'Show Java docs at cursor', (editor, checking) =>
		dependencies.showDocs(editor, checking),
	);
	add('show-java-signature', 'Show Java signature at cursor', (editor, checking) =>
		dependencies.showSignature(editor, checking),
	);
}
