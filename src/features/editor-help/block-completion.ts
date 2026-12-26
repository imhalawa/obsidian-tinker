import {
	autocompletion,
	type Completion,
	type CompletionContext,
	type CompletionResult,
} from '@codemirror/autocomplete';
import { EditorState, type Extension } from '@codemirror/state';
import type { LanguageEntry } from '../language-map';
import { blockContext } from './block-context';
import type { CompletionSource } from './completion-source';

export interface BlockCompletionSettings {
	languages: readonly LanguageEntry[];
	source: CompletionSource;
}

/**
 * Completion popup inside the body of fenced blocks of known languages, never elsewhere.
 *
 * The source goes in through the editor state's language data, as the design asks, so it joins
 * whatever completion Obsidian or another plugin has instead of replacing it (`override` would
 * replace). `autocompletion()` itself only adds the popup and its keys. The source answers null
 * outside our blocks, so the rest of the note never sees a popup from here.
 */
export function blockCompletion(getSettings: () => BlockCompletionSettings): Extension {
	async function complete(context: CompletionContext): Promise<CompletionResult | null> {
		const { languages, source } = getSettings();
		const found = blockContext(context.state.doc.toString(), context.pos, languages);
		if (!found) return null;
		const { wordFrom, ...request } = found;
		const answer = await source.complete(request);
		if (!answer || answer.items.length === 0 || context.aborted) return null;
		const options = answer.items.map((item): Completion => ({
			label: item.label,
			detail: item.detail,
			type: item.kind,
			apply: item.insertText ?? item.label,
			section: answer.label,
		}));
		return { from: wordFrom, options };
	}

	return [
		autocompletion({ activateOnTyping: true }),
		EditorState.languageData.of(() => [{ autocomplete: complete }]),
	];
}
