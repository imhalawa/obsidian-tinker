import { describe, expect, it } from 'vitest';
import { createJavaSource, type CompletionRequest } from '../../../src/features/editor-help';
import type { JavaCompletionRequest, JavaCompletions } from '../../../src/features/java-help';
import type { Completion } from '../../../src/features/lsp';

const at = (line: number, character: number) => ({ line, character });
const found = (label: string, rest: Partial<Completion> = {}): Completion => ({
	label,
	additionalTextEdits: [],
	...rest,
});
const insertion = (line: number, newText: string) => ({
	range: { start: at(line, 0), end: at(line, 0) },
	newText,
});

function setup(items: Completion[] | null) {
	const asked: JavaCompletionRequest[] = [];
	const source = createJavaSource({
		complete(request) {
			asked.push(request);
			const answer: JavaCompletions | null = items && { major: 25, items };
			return Promise.resolve(answer);
		},
	});
	return { source, asked };
}

/** A request for the block, with the cursor at its `|`. */
function request(marked: string, rest: Partial<CompletionRequest> = {}): CompletionRequest {
	return {
		language: 'java',
		blockText: marked.replace('|', ''),
		offsetInBlock: marked.indexOf('|'),
		earlierBlocks: [],
		...rest,
	};
}

const labels = async (items: Completion[], marked: string) => {
	const answer = await setup(items).source.complete(request(marked));
	return answer?.items.map((item) => item.label);
};

describe('the Java completion source', () => {
	it('asks with the earlier blocks first and the place of the cursor', async () => {
		const { source, asked } = setup([found('add')]);

		await source.complete(
			request('int n;\nxs.|\n', { earlierBlocks: ['class A {}\nclass B {}', 'int x;'] }),
		);

		expect(asked).toEqual([
			{
				text: 'class A {}\nclass B {}\nint x;\nint n;\nxs.\n',
				startLines: [0, 2, 3],
				position: at(4, 3),
			},
		]);
	});

	it('names the Java version and passes on signatures and kinds', async () => {
		const { source } = setup([
			found('add', { kind: 2, detail: 'boolean add(String)' }),
			found('name', { kind: 5, detail: 'String name' }),
		]);

		await expect(source.complete(request('xs.|'))).resolves.toEqual({
			label: 'Java 25',
			items: [
				{ label: 'add', kind: 'method', detail: 'boolean add(String)' },
				{ label: 'name', kind: 'property', detail: 'String name' },
			],
		});
	});

	it('turns an added import into a line of the block', async () => {
		const edit = insertion(2, 'import java.util.ArrayList;\n');
		const { source } = setup([found('ArrayList', { additionalTextEdits: [edit] })]);

		const answer = await source.complete(
			request('package p;\nArr|', { earlierBlocks: ['int x;'] }),
		);

		expect(answer?.items[0]?.addedLines).toEqual([
			{ beforeLine: 1, lines: ['import java.util.ArrayList;'] },
		]);
	});

	it.each([
		['is not at the start of a line', { start: at(1, 2), end: at(1, 2) }],
		['replaces text', { start: at(1, 0), end: at(1, 3) }],
		['is in an earlier block', { start: at(0, 0), end: at(0, 0) }],
	])('leaves out an item whose edit %s', async (_name, range) => {
		const edited = found('ArrayList', {
			additionalTextEdits: [{ range, newText: 'import java.util.ArrayList;\n' }],
		});
		const { source } = setup([edited, found('Arrays')]);

		const answer = await source.complete(request('Arr|', { earlierBlocks: ['int x;'] }));

		expect(answer?.items.map((item) => item.label)).toEqual(['Arrays']);
	});

	it('adds the keywords that match what is typed', async () => {
		await expect(labels([found('Integer')], 'in|')).resolves.toEqual([
			'Integer',
			'instanceof',
			'int',
			'interface',
		]);
	});

	it.each([
		['after a dot', 'xs.in|'],
		['after a dot on the line above', 'xs.\n  in|'],
	])('adds no keywords %s', async (_name, marked) => {
		await expect(labels([found('intValue')], marked)).resolves.toEqual(['intValue']);
	});

	it.each([
		['a line comment that ends in a dot', '// Count it.\nin|'],
		['a block comment that ends in a dot', '/* Count it. */ in|'],
	])('adds keywords after %s', async (_name, marked) => {
		await expect(labels([found('Integer')], marked)).resolves.toContain('int');
	});

	it('adds no keywords after a dot with a comment behind it', async () => {
		await expect(labels([found('intValue')], 'xs. // next\n  in|')).resolves.toEqual([
			'intValue',
		]);
	});

	it('leaves out the word that is already typed, unless it still adds a line', async () => {
		await expect(labels([found('count'), found('counter')], 'count|')).resolves.toEqual([
			'counter',
		]);
		const edit = insertion(0, 'import java.util.List;\n');
		await expect(
			labels([found('List', { additionalTextEdits: [edit] })], 'List|'),
		).resolves.toEqual(['List']);
	});

	it.each([
		['the helper has no answer', null],
		['the helper finds nothing', []],
	])('gives no answer when %s, so the words answer', async (_name, items) => {
		await expect(setup(items).source.complete(request('cou|'))).resolves.toBeNull();
	});

	it.each([
		['another language', request('cou|', { language: 'python' })],
		['nothing typed', request('int x = 1;\n|')],
		['nothing typed after a comment that ends in a dot', request('// Done.|')],
	])('asks nothing for %s', async (_name, asking) => {
		const { source, asked } = setup([found('counter')]);

		await expect(source.complete(asking)).resolves.toBeNull();

		expect(asked).toEqual([]);
	});

	it('asks for a language key written with capitals', async () => {
		const { source, asked } = setup([found('counter')]);

		await source.complete(request('cou|', { language: 'Java' }));

		expect(asked).toHaveLength(1);
	});

	it('asks with nothing typed when the list was asked for', async () => {
		const { source, asked } = setup([found('counter')]);

		await source.complete(request('|', { explicit: true }));

		expect(asked).toHaveLength(1);
	});
});
