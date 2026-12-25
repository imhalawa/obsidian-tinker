import { RangeSetBuilder, StateField, type EditorState, type Extension } from '@codemirror/state';
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view';
import { editorInfoField } from 'obsidian';
import { findFences } from '../blocks';
import { barPositions } from './bar-positions';
import type { BarDependencies } from './bar-dependencies';
import { createBarForBlock } from './bar-for-block';
import type { RunBar } from './run-bar-view';

class RunBarWidget extends WidgetType {
	private bar: RunBar | null = null;

	constructor(
		private readonly dependencies: BarDependencies,
		private readonly path: string,
		private readonly index: number,
		private readonly language: string,
	) {
		super();
	}

	override eq(other: RunBarWidget): boolean {
		return (
			other.path === this.path &&
			other.index === this.index &&
			other.language === this.language
		);
	}

	override toDOM(view: EditorView): HTMLElement {
		const getCode = () => findFences(view.state.doc.toString())[this.index]?.body ?? '';
		this.bar = createBarForBlock(
			this.dependencies,
			{ path: this.path, index: this.index, language: this.language, getCode },
			view.dom.ownerDocument,
		);
		return this.bar.element;
	}

	override destroy(): void {
		this.bar?.dispose();
		this.bar = null;
	}

	override ignoreEvent(): boolean {
		return true;
	}
}

function buildDecorations(state: EditorState, dependencies: BarDependencies): DecorationSet {
	const path = state.field(editorInfoField, false)?.file?.path;
	const builder = new RangeSetBuilder<Decoration>();
	if (!path) return builder.finish();
	const bars = barPositions(state.doc.toString(), dependencies.getSettings().languages);
	for (const bar of bars) {
		builder.add(
			bar.afterOffset,
			bar.afterOffset,
			Decoration.widget({
				widget: new RunBarWidget(dependencies, path, bar.index, bar.language),
				block: true,
				side: 1,
			}),
		);
	}
	return builder.finish();
}

/** One run bar under each runnable block while editing, in source mode and live preview. */
export function createEditorExtension(dependencies: BarDependencies): Extension {
	return StateField.define<DecorationSet>({
		create: (state) => buildDecorations(state, dependencies),
		update: (decorations, transaction) =>
			transaction.docChanged
				? buildDecorations(transaction.state, dependencies)
				: decorations,
		provide: (field) => EditorView.decorations.from(field),
	});
}
