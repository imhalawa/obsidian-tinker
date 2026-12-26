import {
	CompletionContext,
	type CompletionResult,
	type CompletionSource as CmSource,
} from '@codemirror/autocomplete';
import { EditorState } from '@codemirror/state';
import { keymap } from '@codemirror/view';
import { describe, expect, it } from 'vitest';
import {
	blockCompletion,
	wordsSource,
	type CompletionSource,
} from '../../../src/features/editor-help';
import { defaultLanguages } from '../../../src/features/language-map';

function stateWith(doc: string, source: CompletionSource = wordsSource): EditorState {
	return EditorState.create({
		doc,
		extensions: blockCompletion(() => ({ languages: defaultLanguages('linux'), source })),
	});
}

async function ask(
	state: EditorState,
	position: number,
	explicit = false,
): Promise<CompletionResult | null> {
	const sources = state.languageDataAt<CmSource>('autocomplete', position);
	const first = sources[0];
	if (!first) throw new Error('no completion source registered');
	return first(new CompletionContext(state, position, explicit));
}

describe('blockCompletion', () => {
	const doc = ['hello', '```python', 'total = 1', 'tot', '```', 'tot'].join('\n');

	it('completes inside a known block with the label as section', async () => {
		const position = doc.indexOf('\ntot\n```') + 4;
		const result = await ask(stateWith(doc), position);
		expect(result?.from).toBe(position - 3);
		expect(result?.options).toEqual([
			{
				label: 'total',
				detail: undefined,
				type: 'variable',
				apply: 'total',
				boost: 2,
				section: 'Words in this block',
			},
		]);
	});

	it('stays silent outside a block', async () => {
		expect(await ask(stateWith(doc), doc.length)).toBeNull();
	});

	it('stays silent in a block of an unknown language', async () => {
		const text = '```ruby\ntot = 1\ntot\n```';
		expect(await ask(stateWith(text), text.indexOf('\n```', 8))).toBeNull();
	});

	it('uses insertText and detail from the source', async () => {
		const source: CompletionSource = {
			complete: () =>
				Promise.resolve({
					label: 'Test source',
					items: [
						{
							label: 'print',
							detail: 'builtin',
							kind: 'function',
							insertText: 'print()',
						},
					],
				}),
		};
		const text = '```python\npr\n```';
		const result = await ask(stateWith(text, source), 12);
		expect(result?.options[0]).toMatchObject({
			label: 'print',
			detail: 'builtin',
			type: 'function',
			apply: 'print()',
			section: 'Test source',
		});
	});

	it('stays silent when the source gives nothing', async () => {
		const silent: CompletionSource = { complete: () => Promise.resolve(null) };
		expect(await ask(stateWith('```python\npr\n```', silent), 12)).toBeNull();
	});

	it('hands the source the block text and earlier blocks', async () => {
		const requests: unknown[] = [];
		const spy: CompletionSource = {
			complete: (request) => {
				requests.push(request);
				return Promise.resolve(null);
			},
		};
		const text = '```python\na = 1\n```\n```python\nb\n```';
		await ask(stateWith(text, spy), text.indexOf('b') + 1);
		expect(requests).toEqual([
			{
				language: 'python',
				blockText: 'b',
				offsetInBlock: 1,
				earlierBlocks: ['a = 1'],
				explicit: false,
			},
		]);
	});

	it('passes explicit requests through', async () => {
		const requests: { explicit?: boolean }[] = [];
		const spy: CompletionSource = {
			complete: (request) => {
				requests.push(request);
				return Promise.resolve(null);
			},
		};
		await ask(stateWith('```python\n\n```', spy), 10, true);
		expect(requests[0]?.explicit).toBe(true);
	});

	it('maps rank to boost', async () => {
		const source: CompletionSource = {
			complete: () =>
				Promise.resolve({
					label: 'Test source',
					items: [{ label: 'print', rank: 2 }, { label: 'plain' }],
				}),
		};
		const result = await ask(stateWith('```python\npr\n```', source), 12);
		expect(result?.options.map((option) => option.boost)).toEqual([2, undefined]);
	});

	// With filter: false, CodeMirror lists the options as given and ignores boost.
	it('lists higher ranks first and keeps the source order among equal ranks', async () => {
		const source: CompletionSource = {
			complete: () =>
				Promise.resolve({
					label: 'Test source',
					items: [
						{ label: 'pr_keyword', rank: 0 },
						{ label: 'pr_unranked' },
						{ label: 'pr_first', rank: 2 },
						{ label: 'pr_earlier', rank: 1 },
						{ label: 'pr_second', rank: 2 },
					],
				}),
		};
		const result = await ask(stateWith('```python\npr\n```', source), 12);
		expect(result?.options.map((option) => option.label)).toEqual([
			'pr_first',
			'pr_second',
			'pr_earlier',
			'pr_keyword',
			'pr_unranked',
		]);
	});

	it('lists a match in the typed case before a higher rank', async () => {
		const text = '```python\nprint = 1\n```\n```python\nPrint = 2\npr\n```';
		const result = await ask(stateWith(text), text.lastIndexOf('pr') + 2);
		expect(result?.options.map((option) => option.label).slice(0, 2)).toEqual([
			'print',
			'Print',
		]);
	});

	it('replaces the whole word when the cursor is inside it', async () => {
		const text = '```python\ntotal = 1\ntotalx\n```';
		const cursor = text.indexOf('totalx') + 2;
		const result = await ask(stateWith(text), cursor);
		expect(result?.from).toBe(cursor - 2);
		expect(result?.to).toBe(cursor + 4);
	});

	it('asks again when the prefix changes, also when it gets shorter', async () => {
		const text = '```python\nwh\n```';
		const typed = await ask(stateWith(text), text.indexOf('wh') + 2);
		expect(typed?.validFor).toBeUndefined();
		const options = async (doc: string, at: number) =>
			(await ask(stateWith(doc), at))?.options.map((option) => option.label);
		expect(await options(text, 12)).toContain('while');
		expect(await options(text, 12)).not.toContain('with');
		const shorter = '```python\nw\n```';
		expect(await options(shorter, 11)).toContain('with');
	});

	it('stays silent when no fence opens above the cursor', async () => {
		expect(await ask(stateWith('just text\ntot', wordsSource), 13)).toBeNull();
	});

	it('answers again after the note changes', async () => {
		const state = stateWith('```python\nabc\nab\n```');
		const edited = state.update({ changes: { from: 13, insert: 'x' } }).state;
		expect((await ask(edited, 17))?.options[0]?.label).toBe('abcx');
	});

	it('keeps the default completion keys and adds only Tab and Enter', () => {
		const keys = stateWith(doc)
			.facet(keymap)
			.flat()
			.map((binding) => binding.key);
		expect(keys).toContain('Tab');
		expect(keys).toContain('Enter');
		expect(keys).toContain('ArrowDown');
		expect(keys).toContain('Escape');
		expect(keys.filter((key) => key === 'Escape')).toHaveLength(1);
	});
});
