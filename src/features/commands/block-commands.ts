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
	languages: LanguageEntry[],
): Target | null {
	const path = context.file?.path;
	if (!path) return null;
	const found = fenceAtLine(findFences(editor.getValue()), editor.getCursor().line);
	if (!found || !findLanguage(languages, found.fence.language)) return null;
	return { path, index: found.index, language: found.fence.language, code: found.fence.body };
}

/** Commands for the block under the cursor. No default hotkeys: the user binds keys in Obsidian. */
export function registerBlockCommands(plugin: Plugin, dependencies: CommandDependencies): void {
	const add = (id: string, name: string, act: (target: Target) => void) => {
		plugin.addCommand({
			id,
			name,
			editorCheckCallback: (checking, editor, context) => {
				const target = targetAt(editor, context, dependencies.getLanguages());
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
		(target) =>
			void dependencies.registry
				.sessionFor(target.path, target.index, target.code)
				.stop()
				.catch(() => undefined),
	);
	add('clear-block', 'Clear output of block at cursor', (target) =>
		dependencies.registry.clear(target.path, target.index),
	);
	add('focus-output', 'Focus output of block at cursor', (target) => {
		dependencies.directory.focusOutput(target.path, target.index);
	});
	plugin.addCommand({
		id: 'stop-all',
		name: 'Stop all running blocks',
		callback: () => dependencies.registry.stopAll(),
	});
}
