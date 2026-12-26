/** Where a comment or a literal that starts at `at` ends, or `at` itself when none starts there. */
export function afterSkipped(code: string, at: number): number {
	const after = (close: string, from: number) => {
		const found = code.indexOf(close, from);
		return found < 0 ? code.length : found + close.length;
	};
	if (code.startsWith('//', at)) return after('\n', at);
	if (code.startsWith('/*', at)) return after('*/', at + 2);
	if (code.startsWith('"""', at)) return after('"""', at + 3);
	const quote = code[at];
	if (quote !== '"' && quote !== "'") return at;
	let end = at + 1;
	while (end < code.length && code[end] !== quote && code[end] !== '\n')
		end += code[end] === '\\' ? 2 : 1;
	return end + 1;
}

/** Whether the code ends after a dot. Blanks, comments and literals do not count. */
export function endsAfterDot(code: string): boolean {
	let last = '';
	let at = 0;
	while (at < code.length) {
		const skipped = afterSkipped(code, at);
		if (skipped !== at) {
			at = skipped;
			continue;
		}
		const character = code[at] ?? '';
		if (character.trim() !== '') last = character;
		at += 1;
	}
	return last === '.';
}
