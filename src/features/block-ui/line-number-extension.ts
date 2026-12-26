import { RangeSetBuilder, StateField, type EditorState, type Extension } from '@codemirror/state';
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
	for (const { line, number } of codeLineNumbers(state.doc.toString(), settings.languages)) {
		if (line > state.doc.lines) continue;
		builder.add(
			state.doc.line(line).from,
			state.doc.line(line).from,
			Decoration.line({
				attributes: {
					class: classes.filter(Boolean).join(' '),
					...(settings.showLineNumbers ? { 'data-tinker-line': String(number) } : {}),
				},
			}),
		);
	}
	return builder.finish();
}

/** Line numbers and line wrapping for the code of runnable blocks while editing. */
export function createLineNumberExtension(getSettings: () => TinkerSettings): Extension {
	return StateField.define<DecorationSet>({
		create: (state) => numberedLineDecorations(state, getSettings()),
		update: (value, transaction) =>
			transaction.docChanged
				? numberedLineDecorations(transaction.state, getSettings())
				: value,
		provide: (field) => EditorView.decorations.from(field),
	});
}
