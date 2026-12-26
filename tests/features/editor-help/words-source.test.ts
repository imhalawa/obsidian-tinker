import { describe, expect, it } from 'vitest';
import { wordsSource, wordStartBefore } from '../../../src/features/editor-help';

async function labels(
	language: string,
	blockText: string,
	offsetInBlock: number,
	earlierBlocks: string[] = [],
): Promise<string[] | null> {
	const answer = await wordsSource.complete({
		language,
		blockText,
		offsetInBlock,
		earlierBlocks,
	});
	return answer ? answer.items.map((item) => item.label) : null;
}

describe('wordsSource', () => {
	it('is labelled honestly', async () => {
		const answer = await wordsSource.complete({
			language: 'python',
			blockText: 'pas',
			offsetInBlock: 3,
			earlierBlocks: [],
		});
		expect(answer?.label).toBe('Words in this block');
	});

	it.each([
		['java', 'pub', ['public']],
		['python', 'whi', ['while']],
		['go', 'fun', ['func']],
	])('offers %s keywords', async (language, text, expected) => {
		expect(await labels(language, text, text.length)).toEqual(expected);
	});

	it.each([
		['java', 'cons', 'const'],
		['java', 'got', 'goto'],
		['java', 'nat', 'native'],
		['java', 'stri', 'strictfp'],
		['java', 'tran', 'transient'],
		['java', 'yie', 'yield'],
		['python', 'cas', 'case'],
		['python', 'typ', 'type'],
	])('offers the reserved word of %s that starts with %s', async (language, text, expected) => {
		expect(await labels(language, text, text.length)).toEqual([expected]);
	});

	it('offers identifiers from this block', async () => {
		expect(await labels('python', 'total_count = 1\ntot', 19)).toEqual(['total_count']);
	});

	it('offers identifiers from earlier blocks', async () => {
		expect(await labels('python', 'cou', 3, ['counter = 0'])).toEqual(['counter']);
	});

	it('does not offer the word under the cursor', async () => {
		expect(await labels('python', 'helper', 3)).toBeNull();
	});

	it('does offer the same word when it appears somewhere else', async () => {
		expect(await labels('python', 'helper = 1\nhel', 14)).toEqual(['helper']);
	});

	it('does not offer the typed prefix itself', async () => {
		expect(await labels('python', 'x = 1\nx', 7)).toBeNull();
	});

	it('gives null for an empty prefix', async () => {
		expect(await labels('python', 'x = 1\n', 6)).toBeNull();
	});

	it('gives null when nothing matches', async () => {
		expect(await labels('python', 'qqq', 3)).toBeNull();
	});

	it('works for a language without keywords', async () => {
		expect(await labels('ruby', 'name = 1\nna', 11)).toEqual(['name']);
	});

	it('puts the matching letter case first', async () => {
		expect(await labels('ruby', 'Print\nprint\npr', 14)).toEqual(['print', 'Print']);
	});

	it('puts words of this block before words of earlier blocks, then keywords', async () => {
		expect(await labels('python', 'pa_here = 1\npa', 14, ['pa_earlier = 2'])).toEqual([
			'pa_here',
			'pa_earlier',
			'pass',
		]);
	});

	it('lists each word once', async () => {
		expect(await labels('python', 'abc = abc + abc\nab', 18)).toEqual(['abc']);
	});

	it('ignores words inside a longer name only at the start of a name', async () => {
		expect(await labels('python', 'my_total = 1\ntot', 16)).toBeNull();
	});

	it('caps the list', async () => {
		const names = Array.from(
			{ length: 80 },
			(_, index) => `item${String(index).padStart(2, '0')}`,
		);
		const list = await labels(
			'python',
			`${names.join('\n')}\nite`,
			names.join('\n').length + 4,
		);
		expect(list).toHaveLength(30);
	});

	it('does not treat an em dash or other punctuation as part of a name', async () => {
		expect(await labels('java', 'total \u2014 tot', 11)).toEqual(['total']);
		expect(await labels('java', 'total\u2014to', 8)).toEqual(['total']);
	});

	it('finds keywords whatever the case of the language key', async () => {
		expect(await labels('Python', 'whi', 3)).toContain('while');
	});

	it('treats $ and non-ASCII letters as part of a name', async () => {
		expect(await labels('java', '$count = 1;\n$co', 15)).toEqual(['$count']);
	});

	it.each([
		[
			'\u043f\u0435\u0440\u0435\u043c\u0435\u043d\u043d\u0430\u044f = 1\n\u043f\u0435\u0440',
			'\u043f\u0435\u0440\u0435\u043c\u0435\u043d\u043d\u0430\u044f',
		],
		['_private1 = 1\n_pri', '_private1'],
		['v2 = 1\nv', 'v2'],
	])('keeps letters, digits and underscore in the name: %j', async (text, label) => {
		expect(await labels('python', text, text.length)).toContain(label);
	});

	it.each([
		['2fast = 1\n2f', '2fast'],
		['a-b = 1\na-b', 'a-b'],
	])('does not offer %j as one name', async (text, notALabel) => {
		expect((await labels('python', text, text.length)) ?? []).not.toContain(notALabel);
	});
});

describe('decomposed accents', () => {
	it('keeps a combining mark inside the name', async () => {
		expect(await labels('java', 'cafe\u0301Count = 1;\ncaf', 19)).toEqual(['cafe\u0301Count']);
	});
});

describe('wordStartBefore', () => {
	it.each([
		['print(tot', 9, 6],
		['abc', 3, 0],
		['abc ', 4, 4],
		['a.b', 3, 2],
		['', 0, 0],
		['a\u2014b', 3, 2],
		['caf\u00e9x', 5, 0],
	])('in %j at %i the word starts at %i', (text, offset, start) => {
		expect(wordStartBefore(text, offset)).toBe(start);
	});

	it('does not throw on a language key that is an object property', async () => {
		expect(await labels('constructor', 'ab', 2)).toBeNull();
	});

	it('ranks this block above earlier blocks above keywords', async () => {
		const answer = await wordsSource.complete({
			language: 'python',
			blockText: 'pass_a\npa',
			offsetInBlock: 9,
			earlierBlocks: ['pa_b'],
		});
		const rank = (label: string) => answer?.items.find((i) => i.label === label)?.rank ?? -1;
		expect(rank('pass_a')).toBeGreaterThan(rank('pa_b'));
		expect(rank('pa_b')).toBeGreaterThan(rank('pass'));
	});

	it('lists names and keywords for an empty prefix only when explicit', async () => {
		const request = {
			language: 'python',
			blockText: 'total = 1\n',
			offsetInBlock: 10,
			earlierBlocks: ['other = 2'],
		};
		expect(await wordsSource.complete(request)).toBeNull();
		const answer = await wordsSource.complete({ ...request, explicit: true });
		const names = answer?.items.map((item) => item.label) ?? [];
		expect(names.slice(0, 2)).toEqual(['total', 'other']);
		expect(names).toContain('def');
	});
});
