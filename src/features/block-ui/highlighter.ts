/** Code cut into coloured pieces, in a shape that does not depend on Obsidian or Prism. */
export type HighlightToken = string | { types: string[]; content: HighlightToken[] };

export interface Highlighter {
	/** The tokens of the code. Nothing when the language has no grammar. */
	tokenize(code: string, language: string): HighlightToken[] | null;
}

export interface Piece {
	text: string;
	classes: string[];
}

/** A block this long is shown plain, so colouring it cannot hold up the note. */
const longestColoredCode = 100_000;

function tokensOf(code: string, language: string, highlighter: Highlighter | null) {
	if (code.length > longestColoredCode) return [code];
	try {
		return highlighter?.tokenize(code, language.toLowerCase()) ?? [code];
	} catch {
		// A broken grammar must never take the code away.
		return [code];
	}
}

/** The code cut into lines of pieces. A token that runs over several lines is cut with it. */
export function highlightLines(
	code: string,
	language: string,
	highlighter: Highlighter | null,
): Piece[][] {
	const lines: Piece[][] = [[]];
	const walk = (tokens: HighlightToken[], classes: string[]): void => {
		for (const token of tokens) {
			if (typeof token !== 'string') {
				// Only the token's own types: a nested token takes its colour from itself, not from
				// the token around it, so a number inside a string is a number.
				walk(
					token.content,
					token.types.map((name) => `tinker-tok-${name}`),
				);
				continue;
			}
			token.split('\n').forEach((text, position) => {
				if (position > 0) lines.push([]);
				if (text) lines[lines.length - 1]?.push({ text, classes });
			});
		}
	};
	walk(tokensOf(code, language, highlighter), []);
	return lines;
}
