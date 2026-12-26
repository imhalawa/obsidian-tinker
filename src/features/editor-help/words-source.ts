import type { CompletionItem, CompletionSource } from './completion-source';
import { keywordsByLanguage } from './keywords';

const maxItems = 30;

function isWordCharacter(character: string): boolean {
	const code = character.charCodeAt(0);
	const isLetter = (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
	const isDigit = code >= 48 && code <= 57;
	// Anything above ASCII counts, so names in other scripts stay whole.
	return isLetter || isDigit || character === '_' || character === '$' || code > 127;
}

/** Where the word that ends at `offset` starts. Equals `offset` when no word character is before it. */
export function wordStartBefore(text: string, offset: number): number {
	let start = offset;
	while (start > 0 && isWordCharacter(text.charAt(start - 1))) start--;
	return start;
}

function wordEndAfter(text: string, offset: number): number {
	let end = offset;
	while (end < text.length && isWordCharacter(text.charAt(end))) end++;
	return end;
}

/** Names in a text, in order of first use. A name that starts with a digit is a number. */
function namesIn(text: string): string[] {
	const names: string[] = [];
	let start = -1;
	for (let index = 0; index <= text.length; index++) {
		const inWord = index < text.length && isWordCharacter(text.charAt(index));
		if (inWord && start < 0) start = index;
		if (!inWord && start >= 0) {
			const name = text.slice(start, index);
			const first = name.charCodeAt(0);
			if (first < 48 || first > 57) names.push(name);
			start = -1;
		}
	}
	return names;
}

interface Candidate {
	item: CompletionItem;
	/** 0 for this block, 1 for earlier blocks, 2 for keywords. */
	origin: number;
}

/** Keywords and names already used in the note. Needs no server and never runs the program. */
export const wordsSource: CompletionSource = {
	complete({ language, blockText, offsetInBlock, earlierBlocks, explicit }) {
		const wordStart = wordStartBefore(blockText, offsetInBlock);
		const prefix = blockText.slice(wordStart, offsetInBlock);
		if (prefix === '' && !explicit) return Promise.resolve(null);

		const wordEnd = wordEndAfter(blockText, offsetInBlock);
		const elsewhere = `${blockText.slice(0, wordStart)} ${blockText.slice(wordEnd)}`;
		const candidates = new Map<string, Candidate>();
		const add = (name: string, origin: number, kind: string) => {
			if (!candidates.has(name))
				candidates.set(name, { item: { label: name, kind }, origin });
		};
		for (const name of namesIn(elsewhere)) add(name, 0, 'variable');
		for (const name of namesIn(earlierBlocks.join('\n'))) add(name, 1, 'variable');
		const keywords = Object.hasOwn(keywordsByLanguage, language)
			? (keywordsByLanguage[language] ?? [])
			: [];
		for (const name of keywords) add(name, 2, 'keyword');

		const lowerPrefix = prefix.toLowerCase();
		const matches = [...candidates.values()]
			.filter(
				({ item }) =>
					item.label !== prefix && item.label.toLowerCase().startsWith(lowerPrefix),
			)
			.map((candidate) => ({
				candidate,
				rank: candidate.item.label.startsWith(prefix) ? 0 : 1,
			}))
			.sort(
				(a, b) =>
					a.rank - b.rank ||
					a.candidate.origin - b.candidate.origin ||
					(a.candidate.item.label < b.candidate.item.label ? -1 : 1),
			)
			.slice(0, maxItems);
		if (matches.length === 0) return Promise.resolve(null);
		return Promise.resolve({
			label: 'Words in this block',
			items: matches.map(({ candidate }) => ({
				...candidate.item,
				rank: 2 - candidate.origin,
			})),
		});
	},
};
