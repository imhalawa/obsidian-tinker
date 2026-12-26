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
	/** True when the note has a running Java session. */
	hasJavaSession(note: string): boolean;
	/** Ends the Java session of the note and starts a new one. Its variables are lost. */
	restartJavaSession(note: string): void;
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
	const add = (
		id: string,
		name: string,
		act: (target: Target) => void,
		options: {
			/** The block may be of any language, not only one in the language map. */
			anyLanguage?: boolean;
			/** The command is offered only when this is true. */
			available?: (target: Target) => boolean;
		} = {},
	) => {
		const { anyLanguage = false, available = () => true } = options;
		plugin.addCommand({
			id,
			name,
			editorCheckCallback: (checking, editor, context) => {
				const languages = anyLanguage ? null : dependencies.getLanguages();
				const target = targetAt(editor, context, languages);
				if (!target || !available(target)) return false;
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
		{ anyLanguage: true },
	);
	add(
		'interrupt-block',
		'Interrupt block at cursor',
		(target) => dependencies.registry.interrupt(target.path, target.index),
		{
			anyLanguage: true,
			available: (target) => dependencies.registry.canInterrupt(target.path, target.index),
		},
	);
	add('clear-block', 'Clear output of block at cursor', (target) =>
		dependencies.registry.clear(target.path, target.index),
	);
	add('focus-output', 'Focus output of block at cursor', (target) => {
		if (!dependencies.directory.focusOutput(target.path, target.index))
			dependencies.notify('This block has no output to focus yet.');
	});
	plugin.addCommand({
		id: 'restart-java-session',
		name: 'Restart Java session of this note',
		editorCheckCallback: (checking, _editor, context) => {
			const path = context.file?.path;
			if (!path || !dependencies.hasJavaSession(path)) return false;
			if (!checking) dependencies.restartJavaSession(path);
			return true;
		},
	});
	plugin.addCommand({
		id: 'stop-all',
		name: 'Stop all running blocks',
		callback: () => dependencies.registry.stopAll(),
	});
}
