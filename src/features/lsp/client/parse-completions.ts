import type { Range } from '../types';
import { isObject } from './json-rpc';
import { rangeOf } from './parse-diagnostics';

export interface TextEdit {
	range: Range;
	newText: string;
}

export interface Completion {
	label: string;
	/** The LSP completion item kind. */
	kind?: number;
	detail?: string;
	insertText?: string;
	/** Edits elsewhere in the text, such as an added import. */
	additionalTextEdits: TextEdit[];
}

function editOf(value: unknown): TextEdit[] {
	if (!isObject(value) || typeof value.newText !== 'string') return [];
	const range = rangeOf(value.range);
	return range ? [{ range, newText: value.newText }] : [];
}

function completionOf(value: unknown): { order: string; item: Completion }[] {
	if (!isObject(value) || typeof value.label !== 'string') return [];
	const { label, kind, detail, insertText, sortText, additionalTextEdits } = value;
	const item: Completion = {
		label,
		additionalTextEdits: Array.isArray(additionalTextEdits)
			? additionalTextEdits.flatMap(editOf)
			: [],
	};
	if (typeof kind === 'number') item.kind = kind;
	if (typeof detail === 'string') item.detail = detail;
	if (typeof insertText === 'string') item.insertText = insertText;
	return [{ order: typeof sortText === 'string' ? sortText : label, item }];
}

/** Reads the result of `textDocument/completion`, a list or an array, in the server's order. */
export function parseCompletions(result: unknown): Completion[] {
	const items: unknown = isObject(result) ? result.items : result;
	if (!Array.isArray(items)) return [];
	return items
		.flatMap(completionOf)
		.sort((a, b) => (a.order < b.order ? -1 : a.order > b.order ? 1 : 0))
		.map(({ item }) => item);
}
