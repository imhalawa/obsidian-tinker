// @vitest-environment happy-dom
import { RangeSetBuilder, type Extension } from '@codemirror/state';
import { Decoration, EditorView } from '@codemirror/view';
import { describe, expect, it } from 'vitest';
import { createErrorExtension } from '../../../src/features/editor-help';
import type { Diagnostic } from '../../../src/features/lsp';

const note = 'Prose\n```java\nint a = x;\n```\n```python\ny\n```';

interface Request {
	text: string;
	startLines: number[];
}

function setup(start: { path?: string; doc?: string; others?: Extension } = { path: 'a.md' }) {
	const checked: Request[] = [];
	const state = { open: 0, closed: 0, path: start.path };
	let publish: (diagnostics: Diagnostic[]) => void = () => undefined;
	const help = createErrorExtension({
		language: 'java',
		notePath: () => state.path,
		errors: {
			open(onErrors) {
				state.open += 1;
				let latest: Parameters<typeof onErrors>[1] | undefined;
				publish = (diagnostics) => latest && onErrors(diagnostics, latest);
				return {
					check(request) {
						latest = request;
						checked.push(request);
					},
					close: () => (state.closed += 1),
				};
			},
		},
	});
	const view = new EditorView({
		doc: start.doc ?? note,
		extensions: [help.extension, start.others ?? []],
	});
	const type = (before: string, text: string, userEvent: string | undefined = 'input.type') =>
		view.dispatch({
			changes: { from: view.state.doc.toString().indexOf(before), insert: text },
			userEvent,
		});
	const error = (character: number): Diagnostic => ({
		range: { start: { line: 0, character }, end: { line: 0, character: character + 1 } },
		message: 'cannot find symbol',
	});
	const marked = () =>
		[...view.dom.querySelectorAll('.tinker-error')].map((element) => element.textContent);
	return { view, checked, state, type, publish: (d: Diagnostic[]) => publish(d), error, marked };
}

describe('the error extension', () => {
	it('checks nothing when a note opens', () => {
		const { state } = setup();
		expect(state.open).toBe(0);
	});

	it('checks a Java block when the user types in it', () => {
		const { type, checked } = setup();
		type('int a', 'int b = 1;\n');
		expect(checked).toEqual([{ text: 'int b = 1;\nint a = x;', startLines: [0], block: 0 }]);
	});

	it.each(['Prose', 'y'])('checks nothing when the user types before %s', (place) => {
		const { type, state } = setup();
		type(place, 'z');
		expect(state.open).toBe(0);
	});

	it('checks nothing when the text changes without the user', () => {
		const { type, state } = setup();
		type('int a', 'int b = 1;\n', 'set');
		expect(state.open).toBe(0);
	});

	it('takes any change in the focused editor as the user’s', () => {
		const { view, type, checked } = setup();
		document.body.append(view.dom);
		view.focus();
		type('int a', 'int b = 1;\n', 'set');
		expect(checked).toHaveLength(1);
		view.destroy();
	});

	it('underlines the errors that come back', () => {
		const { type, publish, error, marked } = setup();
		type('int a', ' ');
		publish([error(9)]);
		expect(marked()).toEqual(['x']);
	});

	it('keeps one underline over text the highlighter colours piece by piece', () => {
		// Obsidian wraps each token of code in an element of its own, at a lower precedence than plugins.
		const tokens = new RangeSetBuilder<Decoration>();
		const doc = '```java\nString s = twice(2);\n```';
		for (const token of ['twice', '(', '2', ')']) {
			const from = doc.indexOf(token);
			tokens.add(from, from + token.length, Decoration.mark({ class: 'token' }));
		}
		const others = EditorView.decorations.of(tokens.finish());
		const { type, publish, marked } = setup({ path: 'a.md', doc, others });
		type('String', ' ');
		publish([
			{
				range: { start: { line: 0, character: 12 }, end: { line: 0, character: 20 } },
				message: 'incompatible types',
			},
		]);
		expect(marked()).toEqual(['twice(2)']);
	});

	it('takes the underline away when the error is gone', () => {
		const { type, publish, error, marked } = setup();
		type('int a', ' ');
		publish([error(9)]);
		type('int a', 'int x = 1;\n');
		publish([]);
		expect(marked()).toEqual([]);
	});

	it('ignores errors for text that has changed since', () => {
		const { type, publish, error, marked } = setup();
		type('int a', ' ');
		type('int a', 'q', 'set');
		publish([error(9)]);
		expect(marked()).toEqual([]);
	});

	it('drops the errors of an edited block whose check another block overtook', () => {
		const doc = '```java\nint a = x;\n```\n```java\nint b = 2;\n```';
		const { type, publish, error, marked } = setup({ path: 'a.md', doc });
		type('int a', ' ');
		publish([error(9)]);
		type('int a', 'int x = 1;\n');
		type('int b', ' ');
		publish([]);
		expect(marked()).toEqual([]);
	});

	it('closes the document when another note takes the editor', async () => {
		const { type, state, publish, error, marked } = setup();
		type('int a', ' ');
		publish([error(9)]);
		state.path = 'b.md';
		type('Prose', 'z');
		await Promise.resolve();
		expect(state.closed).toBe(1);
		expect(marked()).toEqual([]);
	});

	it('checks the first typing when the editor learns its note late', () => {
		const { state, type, checked } = setup({});
		state.path = 'a.md';
		type('int a', ' ');
		expect(checked).toHaveLength(1);
	});

	it('checks typing that arrives together with another note', () => {
		const { state, type, checked } = setup();
		state.path = 'b.md';
		type('int a', ' ');
		expect(checked).toHaveLength(1);
	});

	it('checks nothing when another note loads into the focused editor', () => {
		const { view, state, type, checked } = setup();
		document.body.append(view.dom);
		view.focus();
		state.path = 'b.md';
		type('int a', 'int b = 1;\n', 'set');
		expect(checked).toEqual([]);
		view.destroy();
	});

	it('closes the document with the editor, and draws nothing after', () => {
		const { view, type, state, publish, error } = setup();
		type('int a', ' ');
		view.destroy();
		publish([error(9)]);
		expect(state.closed).toBe(1);
	});
});
