import type { Editor, Plugin } from 'obsidian';
import type { LanguageEntry } from '../language-map';
import { findFences } from '../blocks';
import { planBatch, type BatchMode } from './plan-batch';
import { planRunNext } from './plan-next';
import { describeBatch, runInOrder, type BlockResult } from './run-in-order';

export interface BatchCommandDependencies {
	getLanguages(): LanguageEntry[];
	/** True when Java blocks of a note share a session. */
	shareJava(): boolean;
	/** Runs a block and resolves when it has ended. */
	runBlock(path: string, index: number, language: string, code: string): Promise<BlockResult>;
	/** Starts a block and does not wait for it. */
	requestRun(path: string, index: number, language: string, code: string): void;
	/** Ends the Java session of the note and starts a new one. True when the new one is up. */
	restartJavaSession(note: string): Promise<boolean>;
	notify(message: string): void;
}

const modes: { id: string; name: string; mode: BatchMode }[] = [
	{ id: 'run-all-java-blocks', name: 'Run all Java blocks in this note', mode: 'all' },
	{
		id: 'run-java-blocks-above',
		name: 'Run Java blocks above the cursor and this one',
		mode: 'above',
	},
	{ id: 'run-java-blocks-below', name: 'Run this Java block and the ones below', mode: 'below' },
];

/**
 * Commands that run many blocks, one after the other, in note order. No default hotkeys: the user
 * binds keys in Obsidian. Each one is an explicit action of the user.
 */
export function registerBatchCommands(
	plugin: Plugin,
	dependencies: BatchCommandDependencies,
): void {
	/** Notes that have a batch in progress. A second one would run the same blocks twice. */
	const active = new Set<string>();

	async function runBatch(path: string, editor: Editor, mode: BatchMode, restart: boolean) {
		if (active.has(path)) {
			dependencies.notify('A batch is already running in this note.');
			return;
		}
		active.add(path);
		try {
			await runPlanned(path, editor, mode, restart);
		} catch (error) {
			const reason = error instanceof Error ? error.message : String(error);
			dependencies.notify(`Could not run the blocks: ${reason}`);
		} finally {
			active.delete(path);
		}
	}

	async function runPlanned(path: string, editor: Editor, mode: BatchMode, restart: boolean) {
		const plan = planBatch(
			editor.getValue(),
			editor.getCursor().line,
			mode,
			dependencies.getLanguages(),
			dependencies.shareJava(),
		);
		if (plan.blocks.length === 0) {
			dependencies.notify(
				dependencies.shareJava()
					? 'No Java blocks to run.'
					: 'No Java blocks to run. Turn on sharing between Java blocks in the settings.',
			);
			return;
		}
		if (restart && !(await dependencies.restartJavaSession(path))) return;
		const blockCount = findFences(editor.getValue()).length;
		const result = await runInOrder(plan.blocks, (block) => {
			// The note may be edited while earlier blocks run. Block numbers then point elsewhere.
			const fences = findFences(editor.getValue());
			const now = fences[block.index];
			if (fences.length !== blockCount || now?.body !== block.code)
				return Promise.resolve('changed');
			return dependencies.runBlock(path, block.index, block.language, block.code);
		});
		const message = describeBatch(result, plan.skipped);
		if (message) dependencies.notify(message);
	}

	for (const { id, name, mode } of modes) {
		plugin.addCommand({
			id,
			name,
			editorCheckCallback: (checking, editor, context) => {
				const path = context.file?.path;
				if (!path) return false;
				if (!checking) void runBatch(path, editor, mode, false);
				return true;
			},
		});
	}
	plugin.addCommand({
		id: 'run-block-and-next',
		name: 'Run block and go to next',
		editorCheckCallback: (checking, editor, context) => {
			const path = context.file?.path;
			if (!path) return false;
			const target = planRunNext(
				editor.getValue(),
				editor.getCursor().line,
				dependencies.getLanguages(),
			);
			if (!target) return false;
			if (!checking) {
				dependencies.requestRun(path, target.index, target.language, target.code);
				if (target.nextLine !== null) editor.setCursor({ line: target.nextLine, ch: 0 });
			}
			return true;
		},
	});
	plugin.addCommand({
		id: 'restart-java-and-run-all',
		name: 'Restart Java session and run all blocks',
		editorCheckCallback: (checking, editor, context) => {
			const path = context.file?.path;
			if (!path) return false;
			if (!checking) void runBatch(path, editor, 'all', true);
			return true;
		},
	});
}
