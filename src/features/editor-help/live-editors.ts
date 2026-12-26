import type { EditorState, Extension } from '@codemirror/state';
import { ViewPlugin, type EditorView } from '@codemirror/view';

/**
 * Acts at the cursor of the editor that `isTarget` picks, as a command of the app does. False when
 * there is nothing to act on there. While `checking` it only says so.
 */
export type CursorAction = (
	isTarget: (state: EditorState) => boolean,
	checking: boolean,
) => boolean;

/** Keeps the editors an extension is in, so that a command can reach the one it was run in. */
export function liveEditors(): {
	extension: Extension;
	find(isTarget: (state: EditorState) => boolean): EditorView | undefined;
} {
	const views = new Set<EditorView>();
	const extension = ViewPlugin.define((view) => {
		views.add(view);
		return { destroy: () => void views.delete(view) };
	});
	return { extension, find: (isTarget) => [...views].find((view) => isTarget(view.state)) };
}
