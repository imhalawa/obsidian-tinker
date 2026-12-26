import { completionStatus } from '@codemirror/autocomplete';
import { Prec, StateEffect, StateField, type Extension } from '@codemirror/state';
import {
	closeHoverTooltips,
	getTooltip,
	hoverTooltip,
	keymap,
	showTooltip,
	ViewPlugin,
	type EditorView,
	type Tooltip,
	type ViewUpdate,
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
	/** Keeps the app's own hotkey on F1 from running, until the returned call is made. */
	holdKey: () => () => void;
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
 * for the name at the cursor on F1. Page Up and Page Down scroll those, and Escape closes them.
 */
export function createDocsExtension({
	language,
	docs,
	holdKey,
}: DocsExtensionOptions): DocsExtension {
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
		const found = await ask(view, word, false);
		// CodeMirror would still show an answer that comes after the pointer has gone.
		return view.plugin(watch)?.pointerAway() ? null : found;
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

	/** The Java name at the cursor, or null. */
	function nameAtCursor(view: EditorView): Word | null {
		const word = wordAt(view, view.state.selection.main.head);
		return word && javaPlace(view.state.doc, word.from, language) ? word : null;
	}

	function showAtCursor(view: EditorView): boolean {
		const word = nameAtCursor(view);
		if (!word) return false;
		const { doc, selection } = view.state;
		const wanted = view.plugin(watch)?.question();
		void ask(view, word, true).then((found) => {
			// The answer is for where the cursor was.
			if (wanted?.() && view.state.doc === doc && view.state.selection === selection)
				view.dispatch({ effects: show.of(found) });
		});
		return true;
	}

	function close(view: EditorView): boolean {
		// The list of completions closes first.
		if (completionStatus(view.state) !== null) return false;
		view.plugin(watch)?.drop();
		if (view.state.field(asked)) {
			view.dispatch({ effects: show.of(null) });
			return true;
		}
		if (view.state.field(pointer.active).length === 0) return false;
		view.dispatch({ effects: closeHoverTooltips });
		return true;
	}

	/** Long docs scroll from the keyboard, which stays in the editor. */
	function scroll(view: EditorView, direction: -1 | 1): boolean {
		const shown = view.state.field(asked);
		const box = shown && getTooltip(view, shown)?.dom;
		if (!box || box.scrollHeight <= box.clientHeight) return false;
		box.scrollTop += direction * box.clientHeight;
		return true;
	}

	/** Tells whether an answer that is still on its way is still wanted. */
	const watch = ViewPlugin.define((view) => {
		let questions = 0;
		let away = false;
		const leave = () => (away = true);
		const move = () => (away = false);
		view.dom.addEventListener('mouseleave', leave);
		view.dom.addEventListener('mousemove', move);
		const drop = () => void (questions += 1);
		/** Lets F1 go, while it is held. */
		let release: (() => void) | undefined;
		/** F1 is the app's everywhere but where it shows docs here. */
		function holdOrRelease() {
			if (view.hasFocus && nameAtCursor(view)) release ??= holdKey();
			else {
				release?.();
				release = undefined;
			}
		}
		return {
			drop,
			/** Starts a question from the keyboard, and says later whether it still stands. */
			question() {
				const mine = ++questions;
				return () => mine === questions;
			},
			pointerAway: () => away,
			update(update: ViewUpdate) {
				if (update.focusChanged || update.selectionSet || update.docChanged)
					holdOrRelease();
				if (!update.focusChanged || view.hasFocus) return;
				// The docs do not stay over another pane, nor open there later.
				drop();
				if (!view.state.field(asked)) return;
				// A change cannot be dispatched from inside an update.
				queueMicrotask(() => view.dispatch({ effects: show.of(null) }));
			},
			destroy() {
				drop();
				release?.();
				view.dom.removeEventListener('mouseleave', leave);
				view.dom.removeEventListener('mousemove', move);
			},
		};
	});

	const keys = Prec.highest(
		keymap.of([
			{ key: 'F1', run: showAtCursor },
			{ key: 'Escape', run: close },
			{ key: 'PageDown', run: (view) => scroll(view, 1) },
			{ key: 'PageUp', run: (view) => scroll(view, -1) },
		]),
	);

	return { extension: [asked, pointer, watch, keys], hover };
}
