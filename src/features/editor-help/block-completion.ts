import {
	acceptCompletion,
	autocompletion,
	closeCompletion,
	completionStatus,
	insertCompletionText,
	pickedCompletion,
	type Completion,
	type CompletionContext,
	type CompletionResult,
} from '@codemirror/autocomplete';
import { EditorState, Prec, type Extension, type Text } from '@codemirror/state';
import { keymap, type EditorView } from '@codemirror/view';
import { findFences, type Fence } from '../blocks';
import type { LanguageEntry } from '../language-map';
import { addedLineChanges } from './added-lines';
import { blockContext } from './block-context';
import type { AddedLines, CompletionItem, CompletionSource } from './completion-source';

export interface BlockCompletionSettings {
	languages: readonly LanguageEntry[];
	source: CompletionSource;
}

interface ParsedNote {
	note: string;
	fences: Fence[];
}

// The parse lives as long as the document object. A new edit makes a new document.
const parsedNotes = new WeakMap<Text, ParsedNote>();

function parsedNote(doc: Text): ParsedNote {
	let parsed = parsedNotes.get(doc);
	if (!parsed) {
		const note = doc.toString();
		parsed = { note, fences: findFences(note) };
		parsedNotes.set(doc, parsed);
	}
	return parsed;
}

/** Cheap test before any parsing: is there a fence marker on or above the cursor line? */
function fenceMayOpenAbove(doc: Text, pos: number): boolean {
	for (let number = doc.lineAt(pos).number - 1; number >= 1; number--) {
		const text = doc.line(number).text;
		if (text.includes('```') || text.includes('~~~')) return true;
	}
	return false;
}

/** Is the cursor in the body of a block of a known language? Only then do our keys act. */
function cursorInBlockBody(
	state: EditorState,
	getSettings: () => BlockCompletionSettings,
): boolean {
	const head = state.selection.main.head;
	if (!fenceMayOpenAbove(state.doc, head)) return false;
	const { note, fences } = parsedNote(state.doc);
	return blockContext(note, head, getSettings().languages, fences) !== null;
}

/** Accepts an item that also adds lines, in one step, so one undo takes both back. */
function insertWithLines(item: CompletionItem, added: readonly AddedLines[]) {
	return (view: EditorView, completion: Completion, from: number, to: number) => {
		const { doc } = view.state;
		const line = doc.lineAt(from).number - 1;
		const fence = parsedNote(doc).fences.find(
			(one) => line > one.openLine && line < one.closeLine,
		);
		// The added lines come first: a line added where the word starts goes before the word.
		view.dispatch(
			{ changes: fence ? addedLineChanges(doc, fence, added) : [] },
			{
				// The word goes in at every cursor, as it does for a plain item.
				...insertCompletionText(view.state, item.insertText ?? item.label, from, to),
				annotations: pickedCompletion.of(completion),
			},
		);
	};
}

/**
 * Completion popup inside the body of fenced blocks of known languages, never elsewhere.
 *
 * The source goes in through the editor state's language data, as the design asks, so it joins
 * whatever completion Obsidian or another plugin has instead of replacing it (`override` would
 * replace). `autocompletion()` adds the popup. Tab accepts inside our blocks, and Enter closes the list there and stays a newline. Every other key is the default. The source answers null
 * outside our blocks, so the rest of the note never sees a popup from here.
 */
export function blockCompletion(getSettings: () => BlockCompletionSettings): Extension {
	async function complete(context: CompletionContext): Promise<CompletionResult | null> {
		const { languages, source } = getSettings();
		const doc = context.state.doc;
		if (!fenceMayOpenAbove(doc, context.pos)) return null;
		const { note, fences } = parsedNote(doc);
		const found = blockContext(note, context.pos, languages, fences);
		if (!found) return null;
		const { wordFrom, wordTo, ...request } = found;
		const answer = await source.complete({ ...request, explicit: context.explicit });
		if (!answer || answer.items.length === 0 || context.aborted) return null;
		// filter: false also makes CodeMirror list the options as given, without boost. Matches in
		// the typed case come first, then higher ranks. The sort is stable.
		const prefix = context.state.sliceDoc(wordFrom, context.pos);
		const exact = (item: CompletionItem) => Number(item.label.startsWith(prefix));
		const ranked = [...answer.items].sort(
			(a, b) => exact(b) - exact(a) || (b.rank ?? 0) - (a.rank ?? 0),
		);
		const options = ranked.map((item): Completion => ({
			label: item.label,
			detail: item.detail,
			type: item.kind,
			apply: item.addedLines?.length
				? insertWithLines(item, item.addedLines)
				: (item.insertText ?? item.label),
			section: answer.label,
			boost: item.rank,
		}));
		// No validFor: CodeMirror then asks again when the prefix changes, longer or shorter.
		// filter: false, because the source already filtered. CodeMirror would match the options
		// against the whole word, also the part after the cursor, and drop a good match.
		return { from: wordFrom, to: wordTo, options, filter: false };
	}

	const blockKeys = Prec.highest(
		keymap.of([
			{
				key: 'Enter',
				run: (view) => {
					if (
						completionStatus(view.state) !== null &&
						cursorInBlockBody(view.state, getSettings)
					)
						closeCompletion(view);
					return false;
				},
			},
			{
				key: 'Tab',
				run: (view) => cursorInBlockBody(view.state, getSettings) && acceptCompletion(view),
			},
		]),
	);

	return [
		blockKeys,
		autocompletion({ activateOnTyping: true }),
		EditorState.languageData.of(() => [{ autocomplete: complete }]),
	];
}
