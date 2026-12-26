// @vitest-environment happy-dom
import { completionStatus, startCompletion } from '@codemirror/autocomplete';
import { EditorState } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import { afterEach, describe, expect, it } from 'vitest';
import { blockCompletion, wordsSource } from '../../../src/features/editor-help';
import { defaultLanguages } from '../../../src/features/language-map';

const views: EditorView[] = [];
afterEach(() => {
	while (views.length) views.pop()?.destroy();
});

function viewAt(doc: string, cursor: number): EditorView {
	const view = new EditorView({
		parent: document.body,
		state: EditorState.create({
			doc,
			selection: { anchor: cursor },
			extensions: blockCompletion(() => ({
				languages: defaultLanguages('linux'),
				source: wordsSource,
			})),
		}),
	});
	views.push(view);
	return view;
}

function press(view: EditorView, key: string): boolean {
	for (const group of view.state.facet(keymap)) {
		for (const binding of group) {
			if (binding.key === key && binding.run?.(view)) return true;
			if (binding.key === key && binding.run) return false;
		}
	}
	return false;
}

async function openList(view: EditorView): Promise<void> {
	startCompletion(view);
	for (let tries = 0; tries < 50 && completionStatus(view.state) !== 'active'; tries++)
		await new Promise((resolve) => setTimeout(resolve, 10));
	// CodeMirror ignores Tab for a short moment after the list opens.
	await new Promise((resolve) => setTimeout(resolve, 100));
}

const inBlock = '```python\ntotal = 1\ntot\n```';
const inBlockCursor = inBlock.indexOf('\ntot\n```') + 4;

describe('block completion keys', () => {
	it('closes the list on Enter inside a block and leaves the newline to the editor', async () => {
		const view = viewAt(inBlock, inBlockCursor);
		await openList(view);
		expect(completionStatus(view.state)).toBe('active');
		expect(press(view, 'Enter')).toBe(false);
		expect(completionStatus(view.state)).toBeNull();
	});

	it('accepts on Tab inside a block', async () => {
		const view = viewAt(inBlock, inBlockCursor);
		await openList(view);
		expect(press(view, 'Tab')).toBe(true);
		expect(view.state.doc.toString()).toContain('\ntotal\n```');
	});

	it('does nothing on Tab or Enter outside a block', () => {
		const text = 'plain\n' + inBlock;
		const view = viewAt(text, 5);
		expect(press(view, 'Tab')).toBe(false);
		expect(press(view, 'Enter')).toBe(false);
	});
});
