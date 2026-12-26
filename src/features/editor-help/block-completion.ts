import {
	acceptCompletion,
	autocompletion,
	closeCompletion,
	moveCompletionSelection,
	startCompletion,
	type Completion,
	type CompletionContext,
	type CompletionResult,
} from '@codemirror/autocomplete';
import { EditorState, Prec, type Extension, type Text } from '@codemirror/state';
import { keymap } from '@codemirror/view';
import { typedWord } from '../../text/patterns';
import { findFences, type Fence } from '../blocks';
import type { LanguageEntry } from '../language-map';
import { blockContext } from './block-context';
import type { CompletionSource } from './completion-source';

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

// Not done: the whole-note parse still reruns after each edit (finding 3), and a note with
// unclosed fences keeps the first one open (finding 6).
const tabOnlyKeys = Prec.highest(
	keymap.of([
		{ key: 'Ctrl-Space', run: startCompletion },
		{ key: 'Escape', run: closeCompletion },
		{ key: 'ArrowDown', run: moveCompletionSelection(true) },
		{ key: 'ArrowUp', run: moveCompletionSelection(false) },
		{ key: 'PageDown', run: moveCompletionSelection(true, 'page') },
		{ key: 'PageUp', run: moveCompletionSelection(false, 'page') },
		{ key: 'Tab', run: acceptCompletion },
	]),
);

/**
 * Completion popup inside the body of fenced blocks of known languages, never elsewhere.
 *
 * The source goes in through the editor state's language data, as the design asks, so it joins
 * whatever completion Obsidian or another plugin has instead of replacing it (`override` would
 * replace). `autocompletion()` adds the popup. Its own keys are off: Tab accepts, so Enter stays a newline. The source answers null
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
		const { wordFrom, ...request } = found;
		const answer = await source.complete({ ...request, explicit: context.explicit });
		if (!answer || answer.items.length === 0 || context.aborted) return null;
		const options = answer.items.map((item): Completion => ({
			label: item.label,
			detail: item.detail,
			type: item.kind,
			apply: item.insertText ?? item.label,
			section: answer.label,
			boost: item.rank,
		}));
		return { from: wordFrom, options, validFor: typedWord };
	}

	return [
		autocompletion({ activateOnTyping: true, defaultKeymap: false }),
		tabOnlyKeys,
		EditorState.languageData.of(() => [{ autocomplete: complete }]),
	];
}
