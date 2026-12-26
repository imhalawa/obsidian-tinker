import type { CompletionItem, CompletionSource } from './completion-source';
import { nameCharacter, startsWithDigit } from '../../text/patterns';
import { keywordsByLanguage } from './keywords';

const maxItems = 30;

function isWordCharacter(character: string): boolean {
	return nameCharacter.test(character);
}

/** The character that ends right before `offset`, whole when it is a surrogate pair. */
function characterBefore(text: string, offset: number): string {
	const code = text.charCodeAt(offset - 1);
	const isLow = code >= 0xdc00 && code <= 0xdfff;
	return isLow && offset >= 2 ? text.slice(offset - 2, offset) : text.charAt(offset - 1);
}

/** The character that starts at `offset`, whole when it is a surrogate pair. */
function characterAt(text: string, offset: number): string {
	const point = text.codePointAt(offset);
	return point === undefined ? '' : String.fromCodePoint(point);
}

/** Where the word that ends at `offset` starts. Equals `offset` when no word character is before it. */
export function wordStartBefore(text: string, offset: number): number {
	let start = offset;
	while (start > 0) {
		const character = characterBefore(text, start);
		if (!isWordCharacter(character)) break;
		start -= character.length;
	}
	return start;
}

/** Where the word that starts at `offset` ends. Equals `offset` when no word character is there. */
export function wordEndAfter(text: string, offset: number): number {
	let end = offset;
	while (end < text.length) {
		const character = characterAt(text, end);
		if (!isWordCharacter(character)) break;
		end += character.length;
	}
	return end;
}

/** Names in a text, in order of first use. A name that starts with a digit is a number. */
function namesIn(text: string): string[] {
	const names: string[] = [];
	let index = 0;
	while (index < text.length) {
		const end = wordEndAfter(text, index);
		if (end === index) {
			index += characterAt(text, index).length;
			continue;
		}
		const name = text.slice(index, end);
		if (!startsWithDigit.test(name)) names.push(name);
		index = end;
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
		const key = language.toLowerCase();
		const keywords = Object.hasOwn(keywordsByLanguage, key)
			? (keywordsByLanguage[key] ?? [])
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
