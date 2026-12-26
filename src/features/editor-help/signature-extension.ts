import { completionStatus } from '@codemirror/autocomplete';
import { Prec, StateEffect, StateField, type EditorState, type Extension } from '@codemirror/state';
import {
	keymap,
	showTooltip,
	ViewPlugin,
	type EditorView,
	type Tooltip,
	type ViewUpdate,
} from '@codemirror/view';
import type { JavaHelp } from '../java-help';
import type { SignatureHelp } from '../lsp';
import { signatureElement } from './help-tooltips';
import { javaPlace, type JavaPlace } from './java-place';
import { liveEditors, type CursorAction } from './live-editors';
import { openParentheses } from './open-parentheses';
import { editedByUser } from './user-edit';

export interface SignatureExtensionOptions {
	/** The fence word of the blocks that get signature help. */
	language: string;
	help: Pick<JavaHelp, 'signatureHelp'>;
	/** The path of the note in this editor, or undefined when it holds no note. */
	notePath: (state: EditorState) => string | undefined;
}

export interface SignatureExtension {
	extension: Extension;
	/** Shows the signature of the call around the cursor. */
	showAtCursor: CursorAction;
}

interface Call {
	place: JavaPlace;
	/** The document offsets of the open parentheses around the cursor, the innermost last. */
	open: number[];
}

interface Signature {
	shown: { open: number; tooltip: Tooltip } | null;
	/** The parenthesis whose signature was closed with Escape. */
	dismissed: number | null;
}

function tooltipAt(pos: number, answer: SignatureHelp): Tooltip {
	return {
		pos,
		above: true,
		create: (view) => ({ dom: signatureElement(view.dom.ownerDocument, answer) }),
	};
}

/** Whether a change typed something that starts an argument. */
function startsArgument(update: ViewUpdate['transactions'][number]): boolean {
	let starts = false;
	update.changes.iterChanges((_fromA, _toA, _fromB, _toB, inserted) => {
		const text = inserted.toString();
		starts ||= text.includes('(') || text.includes(',');
	});
	return starts;
}

/**
 * The signature of the call being written in a Java block, above its parenthesis, with the current
 * parameter set apart. It opens while the person types in a call, or when asked. Escape closes it
 * until the next argument.
 */
export function createSignatureExtension(options: SignatureExtensionOptions): SignatureExtension {
	const { language, help, notePath } = options;
	const editors = liveEditors();
	const show = StateEffect.define<{ open: number; answer: SignatureHelp } | null>();
	const dismiss = StateEffect.define<number>();
	const reopen = StateEffect.define();

	function callAtCursor(state: EditorState): Call | null {
		const place = javaPlace(state.doc, state.selection.main.head, language);
		if (!place) return null;
		const open = openParentheses(place.code, place.offset).map((at) => place.noteOffset(at));
		return open.length ? { place, open } : null;
	}

	const field = StateField.define<Signature>({
		create: () => ({ shown: null, dismissed: null }),
		update(value, transaction) {
			let { shown, dismissed } = value;
			const { changes } = transaction;
			if (transaction.docChanged) {
				if (shown) {
					const open = changes.mapPos(shown.open);
					if (open !== shown.open)
						shown = { open, tooltip: { ...shown.tooltip, pos: open } };
				}
				if (dismissed !== null)
					dismissed = startsArgument(transaction) ? null : changes.mapPos(dismissed);
			}
			const moved = transaction.docChanged || transaction.selection;
			if (moved && (shown || dismissed !== null)) {
				const open = callAtCursor(transaction.state)?.open ?? [];
				if (shown && !open.includes(shown.open)) shown = null;
				if (dismissed !== null && !open.includes(dismissed)) dismissed = null;
			}
			for (const effect of transaction.effects) {
				if (effect.is(show))
					shown = effect.value && {
						open: effect.value.open,
						tooltip: tooltipAt(effect.value.open, effect.value.answer),
					};
				if (effect.is(dismiss)) [shown, dismissed] = [null, effect.value];
				if (effect.is(reopen)) dismissed = null;
			}
			return shown === value.shown && dismissed === value.dismissed
				? value
				: { shown, dismissed };
		},
		provide: (self) => showTooltip.from(self, ({ shown }) => shown?.tooltip ?? null),
	});

	const asker = ViewPlugin.define((view: EditorView) => {
		let path = notePath(view.state);
		let destroyed = false;
		/** One question is out at a time, so fast typing does not pile them up. */
		let asking = false;
		let again = false;
		/** How often the editor lost the focus, so an answer asked before that is dropped. */
		let left = 0;

		async function ask(): Promise<void> {
			again = true;
			if (asking) return;
			asking = true;
			// Waits for the update that asked to end.
			await Promise.resolve();
			while (again && !destroyed) {
				again = false;
				const { doc, selection } = view.state;
				const call = callAtCursor(view.state);
				const open = call?.open.at(-1);
				const { dismissed } = view.state.field(field);
				if (!call || open === undefined) continue;
				if (dismissed !== null && call.open.includes(dismissed)) continue;
				const before = left;
				const answer = await help.signatureHelp(call.place.request);
				// The answer is for the text and the cursor it was asked about.
				if (destroyed || left !== before) continue;
				if (view.state.doc !== doc || view.state.selection !== selection) continue;
				const now = view.state.field(field).dismissed;
				if (now !== null && call.open.includes(now)) continue;
				view.dispatch({ effects: show.of(answer && { open, answer }) });
			}
			asking = false;
		}

		return {
			ask,
			waiting: () => asking,
			update(update: ViewUpdate) {
				const now = notePath(update.state);
				const noteChanged = path !== undefined && now !== path;
				path = now;
				const { shown } = update.state.field(field);
				if (update.focusChanged && !view.hasFocus) left += 1;
				const gone = noteChanged || (update.focusChanged && !view.hasFocus);
				if (gone && shown) {
					// A change cannot be dispatched from inside an update.
					queueMicrotask(() => {
						if (!destroyed) view.dispatch({ effects: show.of(null) });
					});
				}
				if (path === undefined || gone) return;
				const typed = update.docChanged && editedByUser(update, noteChanged);
				// While it is open, or about to be, it follows the cursor.
				if (typed || ((shown || asking) && (update.docChanged || update.selectionSet)))
					void ask();
			},
			destroy() {
				destroyed = true;
			},
		};
	});

	const showAtCursor: CursorAction = (isTarget, checking) => {
		const view = editors.find(isTarget);
		const plugin = view?.plugin(asker);
		if (!view || !plugin || !callAtCursor(view.state)) return false;
		if (checking) return true;
		// Escape is the editor's.
		view.focus();
		view.dispatch({ effects: reopen.of(null) });
		void plugin.ask();
		return true;
	};

	function close(view: EditorView): boolean {
		// The list of completions closes first.
		if (completionStatus(view.state) !== null) return false;
		const { shown } = view.state.field(field);
		const open = shown?.open ?? callAtCursor(view.state)?.open.at(-1);
		// An answer that is still on its way must not open what was just waved off.
		if (open !== undefined && (shown || view.plugin(asker)?.waiting()))
			view.dispatch({ effects: dismiss.of(open) });
		return shown !== null;
	}

	const keys = Prec.highest(keymap.of([{ key: 'Escape', run: close }]));

	return { extension: [editors.extension, field, asker, keys], showAtCursor };
}
