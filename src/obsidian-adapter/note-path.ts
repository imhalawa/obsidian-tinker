import type { EditorState } from '@codemirror/state';
import { editorInfoField, type Editor } from 'obsidian';

/** The path of the note an editor shows, or undefined when it shows none. */
export function notePathOf(state: EditorState): string | undefined {
	return state.field(editorInfoField, false)?.file?.path;
}

/** The app's editor of a CodeMirror state, the same one its commands are given. */
export function editorOf(state: EditorState): Editor | undefined {
	return state.field(editorInfoField, false)?.editor;
}
