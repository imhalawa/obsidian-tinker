import { isObject } from './json-rpc';

export interface Hover {
	/** The code of a fence at the start of the content, or empty. */
	signature: string;
	/** Everything else, as plain text. */
	text: string;
}

const fence = '```';

/** Reads the result of `textDocument/hover`, or null when it says nothing. */
export function parseHover(result: unknown): Hover | null {
	const contents = isObject(result) ? result.contents : undefined;
	const value = isObject(contents) ? contents.value : contents;
	if (typeof value !== 'string' || !value.trim()) return null;
	const codeStart = value.indexOf('\n') + 1;
	const codeEnd = value.indexOf(`\n${fence}`, codeStart);
	if (!value.startsWith(fence) || codeStart === 0 || codeEnd < 0)
		return { signature: '', text: value.trim() };
	return {
		signature: value.slice(codeStart, codeEnd),
		text: value.slice(codeEnd + fence.length + 1).trim(),
	};
}
