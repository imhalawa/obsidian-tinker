import { loadPrism } from 'obsidian';
import type { HighlightToken, Highlighter } from '../features/block-ui/highlighter';

/** What Prism hands back: text, or a token whose content is more of the same. */
interface PrismToken {
	type: string;
	alias?: string | string[];
	content: string | PrismToken | (string | PrismToken)[];
}
interface Prism {
	languages: Record<string, unknown>;
	tokenize(text: string, grammar: unknown): (string | PrismToken)[];
}

const isPrism = (value: unknown): value is Prism =>
	typeof value === 'object' &&
	value !== null &&
	'languages' in value &&
	'tokenize' in value &&
	typeof value.tokenize === 'function';

function convert(tokens: (string | PrismToken)[]): HighlightToken[] {
	return tokens.map((token) =>
		typeof token === 'string'
			? token
			: {
					types: [token.type, ...[token.alias ?? []].flat()],
					content: convert(
						Array.isArray(token.content) ? token.content : [token.content],
					),
				},
	);
}

/** Obsidian's own highlighter (Prism), in a shape the plugin can use. Nothing when it cannot load. */
export async function loadHighlighter(): Promise<Highlighter | null> {
	const prism: unknown = await loadPrism().catch(() => null);
	if (!isPrism(prism)) return null;
	return {
		tokenize: (code, language) => {
			const grammar = prism.languages[language];
			return grammar ? convert(prism.tokenize(code, grammar)) : null;
		},
	};
}
