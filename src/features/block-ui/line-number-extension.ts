import { RangeSetBuilder, StateField, type EditorState } from '@codemirror/state';
import { Decoration, EditorView, type DecorationSet } from '@codemirror/view';
import type { TinkerSettings } from '../settings';
import { codeLineNumbers } from './code-lines';

/**
 * Marks the code lines of runnable blocks. The number is drawn by CSS from `data-tinker-line`,
 * so it is never part of the text: selecting, copying and searching see only the code.
 */
export function numberedLineDecorations(
	state: EditorState,
	settings: Pick<TinkerSettings, 'languages' | 'showLineNumbers' | 'wrapLines'>,
): DecorationSet {
	const builder = new RangeSetBuilder<Decoration>();
	const classes = ['tinker-code-line', settings.wrapLines ? '' : 'tinker-code-nowrap'];
	for (const { line, number, width } of codeLineNumbers(
		state.doc.toString(),
		settings.languages,
	)) {
		if (line > state.doc.lines) continue;
		builder.add(
			state.doc.line(line).from,
			state.doc.line(line).from,
			Decoration.line({
				attributes: {
					class: classes.filter(Boolean).join(' '),
					// Without wrapping, every line of a block is as wide as its longest, so the block's
					// background reaches the end of the longest line. Only a CSS variable is set.
					...(settings.wrapLines ? {} : { style: `--tinker-code-width: ${width}ch` }),
					...(settings.showLineNumbers ? { 'data-tinker-line': String(number) } : {}),
				},
			}),
		);
	}
	return builder.finish();
}

/**
 * Line numbers and line wrapping for the code of runnable blocks while editing.
 * `isNote` says whether the editor shows a note. Canvas cards and popovers do not, and get none.
 */
export function createLineNumberExtension(
	getSettings: () => TinkerSettings,
	isNote: (state: EditorState) => boolean,
): StateField<DecorationSet> {
	const build = (state: EditorState) =>
		isNote(state) ? numberedLineDecorations(state, getSettings()) : Decoration.none;
	return StateField.define<DecorationSet>({
		create: build,
		update: (value, transaction) =>
			transaction.docChanged || isNote(transaction.startState) !== isNote(transaction.state)
				? build(transaction.state)
				: value,
		provide: (field) => EditorView.decorations.from(field),
	});
}
