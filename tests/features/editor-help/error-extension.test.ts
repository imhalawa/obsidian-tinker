// @vitest-environment happy-dom
import { EditorView } from '@codemirror/view';
import { describe, expect, it } from 'vitest';
import { createErrorExtension } from '../../../src/features/editor-help';
import type { Diagnostic } from '../../../src/features/lsp';

const note = 'Prose\n```java\nint a = x;\n```\n```python\ny\n```';

interface Request {
	text: string;
	startLines: number[];
}

function setup() {
	const checked: Request[] = [];
	const state = { open: 0, closed: 0, path: 'a.md' };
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
	const view = new EditorView({ doc: note, extensions: help.extension });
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

	it('closes the document with the editor, and draws nothing after', () => {
		const { view, type, state, publish, error } = setup();
		type('int a', ' ');
		view.destroy();
		publish([error(9)]);
		expect(state.closed).toBe(1);
	});
});
