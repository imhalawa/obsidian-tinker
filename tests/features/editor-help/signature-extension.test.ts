// @vitest-environment happy-dom
import { EditorState } from '@codemirror/state';
import { EditorView, keymap, showTooltip, type Tooltip } from '@codemirror/view';
import { afterEach, describe, expect, it } from 'vitest';
import { createSignatureExtension } from '../../../src/features/editor-help';
import type { JavaPositionRequest } from '../../../src/features/java-help';
import type { SignatureHelp } from '../../../src/features/lsp';

const views: EditorView[] = [];
afterEach(() => {
	while (views.length) views.pop()?.destroy();
});

const note = 'Prose\n```java\nint a;\n\n```';
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const max: SignatureHelp = {
	label: 'int max(int a, int b)',
	parameter: [8, 13],
	documentation: 'The greater.',
	number: 1,
	count: 4,
};

function setup(options: { answer?: SignatureHelp | null; held?: boolean } = {}) {
	let answer = options.answer === undefined ? max : options.answer;
	const asked: JavaPositionRequest[] = [];
	const waiting: (() => void)[] = [];
	const state = { path: 'a.md' };
	const help = createSignatureExtension({
		language: 'java',
		notePath: () => state.path,
		help: {
			signatureHelp(request) {
				asked.push(request);
				const given = answer;
				return options.held
					? new Promise((resolve) => waiting.push(() => resolve(given)))
					: Promise.resolve(given);
			},
		},
	});
	const view = new EditorView({
		parent: document.body,
		state: EditorState.create({
			doc: note,
			selection: { anchor: note.lastIndexOf('\n```') },
			extensions: help.extension,
		}),
	});
	views.push(view);
	/** Types at the cursor, as the keyboard does. */
	const type = async (text: string, userEvent: string | undefined = 'input.type') => {
		const { head } = view.state.selection.main;
		view.dispatch({
			changes: { from: head, insert: text },
			selection: { anchor: head + text.length },
			userEvent,
		});
		await settle();
	};
	const move = async (by: number) => {
		view.dispatch({ selection: { anchor: view.state.selection.main.head + by } });
		await settle();
	};
	const press = async (key: string): Promise<boolean> => {
		let used = false;
		for (const group of view.state.facet(keymap)) {
			for (const binding of group) {
				if (!used && binding.key === key && binding.run?.(view)) used = true;
			}
		}
		await settle();
		return used;
	};
	const open = () =>
		view.state.facet(showTooltip).filter((tooltip): tooltip is Tooltip => tooltip !== null);
	const dom = () => open()[0]?.create(view).dom;
	const set = (next: SignatureHelp | null) => (answer = next);
	/** Runs the command, for this editor. */
	const command = async (checking = false): Promise<boolean> => {
		const used = help.showAtCursor((one) => one === view.state, checking);
		await settle();
		return used;
	};
	return { view, help, asked, waiting, state, type, move, press, command, open, dom, set };
}

describe('signature help', () => {
	it('shows the signature above the call once its bracket is typed', async () => {
		const { view, asked, type, open, dom } = setup();

		await type('max(');

		expect(asked).toEqual([
			{ text: 'int a;\nmax(', startLines: [0], position: { line: 1, character: 4 } },
		]);
		expect(open()).toMatchObject([{ pos: view.state.selection.main.head - 1, above: true }]);
		const shown = dom();
		expect(shown?.querySelector('.tinker-docs-signature')?.textContent).toBe(
			'int max(int a, int b)',
		);
		expect(shown?.querySelector('.tinker-active-parameter')?.textContent).toBe('int a');
		expect(shown?.querySelector('.tinker-docs-text')?.textContent).toBe('The greater.');
		expect(shown?.querySelector('.tinker-docs-count')?.textContent).toBe('1 of 4');
	});

	it('asks again as the call is written on, and marks the next parameter', async () => {
		const { type, set, dom, asked } = setup();
		await type('max(');
		set({ ...max, parameter: [15, 20] });

		await type('1, ');

		expect(asked).toHaveLength(2);
		expect(dom()?.querySelector('.tinker-active-parameter')?.textContent).toBe('int b');
	});

	it('asks again when the cursor moves inside the call', async () => {
		const { type, move, asked } = setup();
		await type('max(1, 2');

		await move(-3);

		expect(asked).toHaveLength(2);
	});

	it.each<[string, string]>([
		['outside a call', 'b = 1;'],
		['in the body of a lambda', 'run(() -> {'],
	])('asks nothing %s', async (_, text) => {
		const { type, asked, open } = setup();

		await type(text);

		expect(asked).toEqual([]);
		expect(open()).toEqual([]);
	});

	it('asks nothing in prose', async () => {
		const { view, type, asked } = setup();
		view.dispatch({ selection: { anchor: 5 } });

		await type(' f(');

		expect(asked).toEqual([]);
	});

	it('asks nothing when the text changes without the person, or the cursor only moves', async () => {
		const { view, type, move, asked } = setup();
		view.contentDOM.blur();
		await type('max(', 'set');
		await move(-1);
		await move(1);

		expect(asked).toEqual([]);
	});

	it('closes when the call is closed', async () => {
		const { type, open } = setup();
		await type('max(');

		await type(')');

		expect(open()).toEqual([]);
	});

	it('closes when there is no answer any more', async () => {
		const { type, set, open } = setup();
		await type('max(');
		set(null);

		await type('x');

		expect(open()).toEqual([]);
	});

	it('closes on Escape and stays closed while that argument is written', async () => {
		const { type, press, open } = setup();
		await type('max(');

		await expect(press('Escape')).resolves.toBe(true);
		await type('1');

		expect(open()).toEqual([]);
		await expect(press('Escape')).resolves.toBe(false);
	});

	it('comes back after Escape with the next comma', async () => {
		const { type, press, open } = setup();
		await type('max(');
		await press('Escape');

		await type('1,');

		expect(open()).toHaveLength(1);
	});

	it('comes back after Escape when the command asks for it', async () => {
		const { type, press, command, open } = setup();
		await type('max(');
		await press('Escape');

		await expect(command()).resolves.toBe(true);

		expect(open()).toHaveLength(1);
	});

	it('has nothing for the command outside a call, or in another editor', async () => {
		const { help, type, command, asked } = setup();

		await expect(command()).resolves.toBe(false);
		expect(asked).toEqual([]);
		await type('max(');
		expect(help.showAtCursor(() => false, false)).toBe(false);
	});

	it('only says whether there is a call while the app checks', async () => {
		const { type, press, command, open, asked } = setup();
		await type('max(');
		await press('Escape');

		await expect(command(true)).resolves.toBe(true);

		expect(open()).toEqual([]);
		expect(asked).toHaveLength(1);
	});

	it('takes no key to open the signature', () => {
		const { view } = setup();

		const bound = view.state.facet(keymap).flatMap((group) => group.map((one) => one.key));

		expect(bound).toEqual(['Escape']);
	});

	it('asks one at a time, and then about the latest text', async () => {
		const { type, asked, waiting, open } = setup({ held: true });
		await type('max(');
		await type('1');
		await type('2');
		expect(asked).toHaveLength(1);

		waiting.shift()?.();
		await settle();

		// The first answer was for text that has changed since.
		expect(open()).toEqual([]);
		expect(asked.map((one) => one.text)).toEqual(['int a;\nmax(', 'int a;\nmax(12']);
		waiting.shift()?.();
		await settle();
		expect(open()).toHaveLength(1);
	});

	it('does not show an answer that arrives after Escape', async () => {
		const { type, press, waiting, open } = setup({ held: true });
		await type('max(');

		await expect(press('Escape')).resolves.toBe(false);
		waiting.shift()?.();
		await settle();

		expect(open()).toEqual([]);
	});

	it('does not show an answer that arrives after the editor lost the focus', async () => {
		const { view, type, waiting, open } = setup({ held: true });
		const pause = () => new Promise((resolve) => setTimeout(resolve, 30));
		view.focus();
		await pause();
		await type('max(');

		view.contentDOM.blur();
		await pause();
		waiting.shift()?.();
		await settle();

		expect(open()).toEqual([]);
	});

	it('closes when another note takes the editor', async () => {
		const { view, type, state, open } = setup();
		await type('max(');
		state.path = 'b.md';

		view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: note } });
		await settle();

		expect(open()).toEqual([]);
	});
});
