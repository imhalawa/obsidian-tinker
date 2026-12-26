import { completionStatus } from '@codemirror/autocomplete';
import { Prec, StateEffect, StateField, type Extension } from '@codemirror/state';
import {
	closeHoverTooltips,
	hoverTooltip,
	keymap,
	showTooltip,
	ViewPlugin,
	type EditorView,
	type Tooltip,
} from '@codemirror/view';
import type { JavaHelp } from '../java-help';
import type { Hover } from '../lsp';
import { docsElement } from './help-tooltips';
import { javaPlace } from './java-place';
import { wordEndAfter, wordStartBefore } from './words-source';

export interface DocsExtensionOptions {
	/** The fence word of the blocks that get docs. */
	language: string;
	docs: Pick<JavaHelp, 'hover'>;
}

export interface DocsExtension {
	extension: Extension;
	/** What hovering at a place of the document shows. */
	hover(view: EditorView, position: number, side: -1 | 1): Promise<Tooltip | null>;
}

interface Word {
	from: number;
	to: number;
}

/** The name around a document offset, or null. */
function wordAt(view: EditorView, position: number): Word | null {
	const line = view.state.doc.lineAt(position);
	const offset = position - line.from;
	const from = line.from + wordStartBefore(line.text, offset);
	const to = line.from + wordEndAfter(line.text, offset);
	return from < to ? { from, to } : null;
}

function tooltip({ from, to }: Word, answer: Hover): Tooltip {
	return {
		pos: from,
		end: to,
		above: true,
		create: (view) => ({ dom: docsElement(view.dom.ownerDocument, answer) }),
	};
}

/**
 * Docs of a Java name: in a tooltip while the pointer rests on it, beside any error there, and
 * for the name at the cursor on F1. Escape closes them.
 */
export function createDocsExtension({ language, docs }: DocsExtensionOptions): DocsExtension {
	async function ask(view: EditorView, word: Word, start: boolean): Promise<Tooltip | null> {
		const place = javaPlace(view.state.doc, word.from, language);
		if (!place) return null;
		const answer = await docs.hover(place.request, { start });
		return answer && tooltip(word, answer);
	}

	async function hover(view: EditorView, position: number, side: -1 | 1) {
		const word = wordAt(view, position);
		// The pointer must be over the name, not just beside it.
		if (!word || (position === word.from && side < 0) || (position === word.to && side > 0))
			return null;
		return ask(view, word, false);
	}

	const pointer = hoverTooltip(hover, { hideOnChange: true });

	const show = StateEffect.define<Tooltip | null>();
	/** The docs asked for from the keyboard. */
	const asked = StateField.define<Tooltip | null>({
		create: () => null,
		update(value, transaction) {
			let next = transaction.docChanged || transaction.selection ? null : value;
			for (const effect of transaction.effects) if (effect.is(show)) next = effect.value;
			return next;
		},
		provide: (field) => showTooltip.from(field),
	});

	function showAtCursor(view: EditorView): boolean {
		const { head } = view.state.selection.main;
		const word = wordAt(view, head);
		if (!word || !javaPlace(view.state.doc, word.from, language)) return false;
		const { doc, selection } = view.state;
		void ask(view, word, true).then((found) => {
			// The answer is for where the cursor was.
			if (view.state.doc === doc && view.state.selection === selection)
				view.dispatch({ effects: show.of(found) });
		});
		return true;
	}

	function close(view: EditorView): boolean {
		// The list of completions closes first.
		if (completionStatus(view.state) !== null) return false;
		if (view.state.field(asked)) {
			view.dispatch({ effects: show.of(null) });
			return true;
		}
		if (view.state.field(pointer.active).length === 0) return false;
		view.dispatch({ effects: closeHoverTooltips });
		return true;
	}

	/** The docs do not stay over another pane. */
	const blur = ViewPlugin.define((view) => ({
		update(update) {
			if (!update.focusChanged || view.hasFocus || !view.state.field(asked)) return;
			// A change cannot be dispatched from inside an update.
			queueMicrotask(() => view.dispatch({ effects: show.of(null) }));
		},
	}));

	const keys = Prec.highest(
		keymap.of([
			{ key: 'F1', run: showAtCursor },
			{ key: 'Escape', run: close },
		]),
	);

	return { extension: [asked, pointer, blur, keys], hover };
}
