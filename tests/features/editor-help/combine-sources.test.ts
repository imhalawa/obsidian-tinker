import { describe, expect, it } from 'vitest';
import {
	combineSources,
	type CompletionRequest,
	type CompletionSource,
} from '../../../src/features/editor-help';

const request: CompletionRequest = {
	language: 'python',
	blockText: 'pr',
	offsetInBlock: 2,
	earlierBlocks: [],
};

const answering = (label: string): CompletionSource => ({
	complete: () => Promise.resolve({ label, items: [{ label: 'print' }] }),
});
const silent: CompletionSource = { complete: () => Promise.resolve(null) };
const empty: CompletionSource = {
	complete: () => Promise.resolve({ label: 'Empty', items: [] }),
};
const failing: CompletionSource = { complete: () => Promise.reject(new Error('server died')) };
const throwing: CompletionSource = {
	complete: () => {
		throw new Error('bug');
	},
};

describe('combineSources', () => {
	it('returns the answer of the first source that has items', async () => {
		const combined = combineSources([answering('First'), answering('Second')]);
		expect((await combined.complete(request))?.label).toBe('First');
	});

	it.each([
		['null', silent],
		['an empty list', empty],
		['a rejected promise', failing],
		['a thrown error', throwing],
	])('skips a source that gives %s', async (_name, skipped) => {
		const combined = combineSources([skipped, answering('Second')]);
		expect((await combined.complete(request))?.label).toBe('Second');
	});

	it('gives null when no source has items', async () => {
		expect(await combineSources([silent, empty, failing]).complete(request)).toBeNull();
	});

	it('gives null for no sources', async () => {
		expect(await combineSources([]).complete(request)).toBeNull();
	});
});
