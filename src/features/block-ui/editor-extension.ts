import { RangeSetBuilder, StateField, type EditorState, type Extension } from '@codemirror/state';
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view';
import { editorInfoField } from 'obsidian';
import { findFences } from '../blocks';
import { barPositions } from './bar-positions';
import type { BarDependencies } from './bar-dependencies';
import { createBarForBlock } from './bar-for-block';
import { createLineNumberExtension, createLineNumberRefresh } from './line-number-extension';
import type { RunBar } from './run-bar-view';

/** Bars by their element. CodeMirror may keep the element but swap in an equal widget. */
const barsByElement = new WeakMap<HTMLElement, RunBar>();

class RunBarWidget extends WidgetType {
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
		const bar = createBarForBlock(
			this.dependencies,
			{ path: this.path, index: this.index, language: this.language, getCode },
			view.dom.ownerDocument,
		);
		// The gap above the bar is padding on this wrapper. CodeMirror measures block widgets and
		// mishandles margins on them.
		const slot = view.dom.ownerDocument.createElement('div');
		slot.className = 'tinker-bar-slot';
		slot.append(bar.element);
		barsByElement.set(slot, bar);
		return slot;
	}

	override destroy(dom: HTMLElement): void {
		barsByElement.get(dom)?.dispose();
		barsByElement.delete(dom);
	}

	override ignoreEvent(): boolean {
		return true;
	}
}

interface BarField {
	path: string | undefined;
	decorations: DecorationSet;
}

const pathOf = (state: EditorState) => state.field(editorInfoField, false)?.file?.path;

function buildField(state: EditorState, dependencies: BarDependencies): BarField {
	const path = pathOf(state);
	const builder = new RangeSetBuilder<Decoration>();
	if (path) {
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
	}
	return { path, decorations: builder.finish() };
}

/** One run bar under each runnable block while editing, in source mode and live preview. */
export function createEditorExtension(dependencies: BarDependencies): Extension {
	return [
		createBarExtension(dependencies),
		createLineNumberExtension(
			() => dependencies.getSettings(),
			(state) => pathOf(state) !== undefined,
		),
		createLineNumberRefresh((listener) => dependencies.onSettingsChange(listener)),
	];
}

function createBarExtension(dependencies: BarDependencies): Extension {
	return StateField.define<BarField>({
		create: (state) => buildField(state, dependencies),
		update: (value, transaction) =>
			transaction.docChanged || pathOf(transaction.state) !== value.path
				? buildField(transaction.state, dependencies)
				: value,
		provide: (field) => EditorView.decorations.from(field, (value) => value.decorations),
	});
}
