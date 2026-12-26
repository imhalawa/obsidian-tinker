import type { EditorState } from '@codemirror/state';
import { editorInfoField } from 'obsidian';

/** The path of the note an editor shows, or undefined when it shows none. */
export function notePathOf(state: EditorState): string | undefined {
	return state.field(editorInfoField, false)?.file?.path;
}
