import { Prec, type EditorState, type Extension } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { editorInfoField } from 'obsidian';
import type { LanguageEntry } from '../language-map';
import { planRunNext } from './plan-next';

export interface ShiftEnterDependencies {
	/** True while the setting is on. Read at each key press. */
	enabled(): boolean;
	pathOf(state: EditorState): string | undefined;
	getLanguages(): LanguageEntry[];
	requestRun(path: string, index: number, language: string, code: string): void;
}

/**
 * The key handler: runs the block under the cursor and moves to the next one. It answers false,
 * so the key keeps its normal meaning, in text, in a block Tinker cannot run, and when off.
 * A key that is held down runs one block only: the repeats are swallowed inside a block.
 */
export function shiftEnterKeydown(dependencies: ShiftEnterDependencies) {
	return (event: KeyboardEvent, view: EditorView): boolean => {
		if (event.key !== 'Enter' || !event.shiftKey) return false;
		if (event.ctrlKey || event.altKey || event.metaKey) return false;
		if (!dependencies.enabled()) return false;
		const { state } = view;
		const path = dependencies.pathOf(state);
		if (!path) return false;
		const line = state.doc.lineAt(state.selection.main.head).number - 1;
		const target = planRunNext(state.doc.toString(), line, dependencies.getLanguages());
		if (!target) return false;
		event.preventDefault();
		if (event.repeat) return true;
		dependencies.requestRun(path, target.index, target.language, target.code);
		if (target.nextLine !== null && target.nextLine < state.doc.lines) {
			const anchor = state.doc.line(target.nextLine + 1).from;
			view.dispatch({ selection: { anchor }, scrollIntoView: true });
		}
		return true;
	};
}

/** Shift+Enter inside a block you can run, as in Jupyter. Register it with `registerEditorExtension`. */
export function createShiftEnterExtension(
	dependencies: Omit<ShiftEnterDependencies, 'pathOf'>,
): Extension {
	const keydown = shiftEnterKeydown({
		...dependencies,
		pathOf: (state) => state.field(editorInfoField, false)?.file?.path,
	});
	return Prec.high(EditorView.domEventHandlers({ keydown }));
}
