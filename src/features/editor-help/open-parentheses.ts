import { afterSkipped } from './java-code';

/**
 * The offsets of the `(` that are open at `offset` of Java code, the innermost last. Those outside
 * an open `{` do not count: in the body of a lambda the outer call is not what is being written.
 */
export function openParentheses(code: string, offset: number): number[] {
	const before = code.slice(0, offset);
	const open: { bracket: string; at: number }[] = [];
	let at = 0;
	while (at < before.length) {
		const skipped = afterSkipped(before, at);
		if (skipped !== at) {
			at = skipped;
			continue;
		}
		const character = before[at] ?? '';
		if ('([{'.includes(character)) open.push({ bracket: character, at });
		else if (')]}'.includes(character)) open.pop();
		at += 1;
	}
	const body = open.map((one) => one.bracket).lastIndexOf('{');
	return open
		.slice(body + 1)
		.filter((one) => one.bracket === '(')
		.map((one) => one.at);
}
