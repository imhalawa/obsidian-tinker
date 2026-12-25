import { RangeSetBuilder, StateField, type EditorState, type Extension } from '@codemirror/state';
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view';
import { editorInfoField } from 'obsidian';
import { findFences } from '../blocks';
import { barPositions } from './bar-positions';
import type { BarDependencies } from './bar-dependencies';
import { createBarForBlock } from './bar-for-block';
import type { RunBar } from './run-bar-view';

interface MountedBar {
	bar: RunBar;
	/** Which block the bar belongs to. A different key needs a new bar. */
	key: string;
	stopWatching: () => void;
}

/** Bars by their element. CodeMirror may keep the element but swap in another widget. */
const mounted = new WeakMap<HTMLElement, MountedBar>();

class RunBarWidget extends WidgetType {
	constructor(
		private readonly dependencies: BarDependencies,
		private readonly path: string,
		private readonly index: number,
		private readonly language: string,
		private readonly body: string,
	) {
		super();
	}

	private get key(): string {
		return `${this.path}\u0000${this.index}\u0000${this.language}`;
	}

	/** Not equal when the code changed, so CodeMirror asks for `updateDOM` and the bar can refresh. */
	override eq(other: RunBarWidget): boolean {
		return other.key === this.key && other.body === this.body;
	}

	override toDOM(view: EditorView): HTMLElement {
		let bodiesOf: unknown = null;
		let bodies: string[] = [];
		// The note is parsed again only when the document changed, not on every output chunk.
		const getCode = () => {
			if (bodiesOf !== view.state.doc) {
				bodiesOf = view.state.doc;
				bodies = findFences(view.state.doc.toString()).map((fence) => fence.body);
			}
			return bodies[this.index] ?? '';
		};
		const bar = createBarForBlock(
			this.dependencies,
			{ path: this.path, index: this.index, language: this.language, getCode },
			view.dom.ownerDocument,
		);
		// The terminal grows and shrinks while the program runs. Tell the editor to measure again.
		const watcher = new ResizeObserver(() => view.requestMeasure());
		watcher.observe(bar.element);
		mounted.set(bar.element, { bar, key: this.key, stopWatching: () => watcher.disconnect() });
		return bar.element;
	}

	override updateDOM(dom: HTMLElement): boolean {
		const entry = mounted.get(dom);
		if (entry?.key !== this.key) return false;
		entry.bar.refresh();
		return true;
	}

	override destroy(dom: HTMLElement): void {
		const entry = mounted.get(dom);
		entry?.stopWatching();
		entry?.bar.dispose();
		mounted.delete(dom);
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
					widget: new RunBarWidget(dependencies, path, bar.index, bar.language, bar.body),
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
	return StateField.define<BarField>({
		create: (state) => buildField(state, dependencies),
		update: (value, transaction) =>
			transaction.docChanged || pathOf(transaction.state) !== value.path
				? buildField(transaction.state, dependencies)
				: value,
		provide: (field) => EditorView.decorations.from(field, (value) => value.decorations),
	});
}
