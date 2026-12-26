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

	it('maps rank to boost and lets CodeMirror reuse the list while typing a word', async () => {
		const source: CompletionSource = {
			complete: () =>
				Promise.resolve({
					label: 'Test source',
					items: [{ label: 'print', rank: 2 }, { label: 'plain' }],
				}),
		};
		const result = await ask(stateWith('```python\npr\n```', source), 12);
		expect(result?.options.map((option) => option.boost)).toEqual([2, undefined]);
		expect(result?.validFor).toBeInstanceOf(RegExp);
		expect((result?.validFor as RegExp).test('pri_nt9')).toBe(true);
		expect((result?.validFor as RegExp).test('pri nt')).toBe(false);
	});

	it('stays silent when no fence opens above the cursor', async () => {
		expect(await ask(stateWith('just text\ntot', wordsSource), 13)).toBeNull();
	});

	it('answers again after the note changes', async () => {
		const state = stateWith('```python\nabc\nab\n```');
		const edited = state.update({ changes: { from: 13, insert: 'x' } }).state;
		expect((await ask(edited, 17))?.options[0]?.label).toBe('abcx');
	});

	it('accepts on Tab only: Enter is left to the editor', () => {
		const bindings = stateWith(doc).facet(keymap).flat();
		const names = bindings.map((binding) => binding.key);
		expect(names).toContain('Tab');
		expect(names).toContain('Escape');
		expect(names).toContain('ArrowDown');
		expect(names).not.toContain('Enter');
	});
});
