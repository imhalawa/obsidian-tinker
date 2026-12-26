// @vitest-environment happy-dom
import { EditorState } from '@codemirror/state';
import {
	activateHover,
	EditorView,
	hasHoverTooltips,
	keymap,
	showTooltip,
	type Tooltip,
} from '@codemirror/view';
import { afterEach, describe, expect, it } from 'vitest';
import { createDocsExtension } from '../../../src/features/editor-help';
import type { JavaPositionRequest } from '../../../src/features/java-help';
import type { Hover } from '../../../src/features/lsp';

const views: EditorView[] = [];
afterEach(() => {
	while (views.length) views.pop()?.destroy();
});

const note = 'Prose word\n```java\nxs.add(1);\n```';
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
/** CodeMirror tells of a focus change a moment after it happens. */
const pause = () => new Promise((resolve) => setTimeout(resolve, 30));
const answer: Hover = { signature: 'boolean add(E e)', text: 'Appends <b>it</b>.' };

function setup(result: Hover | null = answer, options: { held?: boolean } = {}) {
	const asked: { request: JavaPositionRequest; start: boolean }[] = [];
	/** Lets the answers that are held back arrive. */
	const waiting: (() => void)[] = [];
	/** How many holds on F1 are out. */
	let holds = 0;
	const help = createDocsExtension({
		language: 'java',
		holdKey() {
			holds += 1;
			return () => (holds -= 1);
		},
		docs: {
			hover(request, { start }) {
				asked.push({ request, start });
				return options.held
					? new Promise((resolve) => waiting.push(() => resolve(result)))
					: Promise.resolve(result);
			},
		},
	});
	const view = new EditorView({
		parent: document.body,
		state: EditorState.create({ doc: note, extensions: help.extension }),
	});
	views.push(view);
	const at = (text: string) => view.state.doc.toString().indexOf(text);
	const press = (key: string): boolean => {
		for (const group of view.state.facet(keymap)) {
			for (const binding of group) {
				if (binding.key === key && binding.run?.(view)) return true;
			}
		}
		return false;
	};
	const open = () =>
		view.state.facet(showTooltip).filter((tooltip): tooltip is Tooltip => tooltip !== null);
	const shown = () =>
		open()
			.map((tooltip) => tooltip.create(view).dom.textContent)
			.join('');
	const cursorTo = (offset: number) => view.dispatch({ selection: { anchor: offset } });
	const answers = async () => {
		waiting.splice(0).forEach((give) => give());
		await settle();
	};
	return { view, help, asked, at, press, open, shown, cursorTo, answers, held: () => holds };
}

describe('docs on hover', () => {
	it('shows the signature and the text of the name under the pointer, as text', async () => {
		const { view, help, asked, at } = setup();

		const tooltip = await help.hover(view, at('add') + 1, 1);

		expect(tooltip).toMatchObject({ pos: at('add'), end: at('add') + 3 });
		const { dom } = tooltip?.create(view) ?? { dom: undefined };
		expect(dom?.querySelector('.tinker-docs-signature')?.textContent).toBe('boolean add(E e)');
		expect(dom?.querySelector('.tinker-docs-text')?.textContent).toBe('Appends <b>it</b>.');
		expect(dom?.querySelector('b')).toBeNull();
		expect(asked).toEqual([
			{
				start: false,
				request: {
					text: 'xs.add(1);',
					startLines: [0],
					position: { line: 0, character: 3 },
				},
			},
		]);
	});

	it.each<[string, string, -1 | 1]>([
		['in prose', 'word', 1],
		['on the point after a name', '.add', 1],
		['on the bracket after a name', '(1', 1],
		['on the point before a name', 'add', -1],
	])('asks nothing %s', async (_, text, side) => {
		const { view, help, asked, at } = setup();

		await expect(help.hover(view, at(text), side)).resolves.toBeNull();

		expect(asked).toEqual([]);
	});

	it('drops an answer that arrives after the pointer left the editor', async () => {
		const { view, help, at, answers } = setup(answer, { held: true });
		const found = help.hover(view, at('add'), 1);

		view.dom.dispatchEvent(new MouseEvent('mouseleave'));
		await answers();

		await expect(found).resolves.toBeNull();
	});

	it('answers again once the pointer is back', async () => {
		const { view, help, at } = setup();
		view.dom.dispatchEvent(new MouseEvent('mouseleave'));
		view.dom.dispatchEvent(new MouseEvent('mousemove'));

		await expect(help.hover(view, at('add'), 1)).resolves.not.toBeNull();
	});

	it('shows nothing when there is no answer', async () => {
		const { view, help, at } = setup(null);

		await expect(help.hover(view, at('add'), 1)).resolves.toBeNull();
	});
});

describe('docs from the keyboard', () => {
	it('closes the docs under the pointer on Escape too', async () => {
		const { view, at, press } = setup();
		activateHover(view, at('add'), 1);
		await settle();
		expect(hasHoverTooltips(view.state)).toBe(true);

		expect(press('Escape')).toBe(true);
		expect(hasHoverTooltips(view.state)).toBe(false);
	});

	it('shows the docs of the name at the cursor, and may start Java', async () => {
		const { asked, at, press, shown, cursorTo } = setup();
		cursorTo(at('add') + 3);

		expect(press('F1')).toBe(true);
		await settle();

		expect(shown()).toContain('boolean add(E e)');
		expect(asked.map((one) => one.start)).toEqual([true]);
	});

	it('holds F1 back from the app only on a Java name in the focused editor', async () => {
		const { view, at, cursorTo, held } = setup();
		cursorTo(at('add'));
		expect(held()).toBe(0);

		view.focus();
		await pause();
		expect(held()).toBe(1);
		cursorTo(at('add') + 1);
		expect(held()).toBe(1);
		cursorTo(at('word'));
		expect(held()).toBe(0);
		cursorTo(at('add'));
		view.contentDOM.blur();
		await pause();
		expect(held()).toBe(0);
	});

	it('lets F1 go with the editor', async () => {
		const { view, at, cursorTo, held } = setup();
		view.focus();
		await pause();
		cursorTo(at('add'));

		view.destroy();

		expect(held()).toBe(0);
	});

	it('leaves the key alone outside Java blocks', () => {
		const { asked, press, cursorTo } = setup();
		cursorTo(2);

		expect(press('F1')).toBe(false);
		expect(asked).toEqual([]);
	});

	it('closes on Escape, and leaves Escape alone when nothing is open', async () => {
		const { at, press, open, cursorTo } = setup();
		cursorTo(at('add'));
		press('F1');
		await settle();

		expect(press('Escape')).toBe(true);
		expect(open()).toEqual([]);
		expect(press('Escape')).toBe(false);
	});

	it.each<[string, (view: EditorView) => void]>([
		['moves the cursor', (view) => view.dispatch({ selection: { anchor: 0 } })],
		['types', (view) => view.dispatch({ changes: { from: 0, insert: 'a' } })],
	])('closes when the person %s', async (_, act) => {
		const { view, at, press, open, cursorTo } = setup();
		cursorTo(at('add'));
		press('F1');
		await settle();

		act(view);

		expect(open()).toEqual([]);
	});

	it('shows nothing when the cursor has moved on before the answer', async () => {
		const { at, press, open, cursorTo } = setup();
		cursorTo(at('add'));
		press('F1');
		cursorTo(0);
		await settle();

		expect(open()).toEqual([]);
	});

	it('drops an answer that is still on its way at Escape', async () => {
		const { at, press, open, cursorTo, answers } = setup(answer, { held: true });
		cursorTo(at('add'));
		press('F1');

		press('Escape');
		await answers();

		expect(open()).toEqual([]);
	});

	it('drops an answer that arrives after the editor lost the focus', async () => {
		const { view, at, press, open, cursorTo, answers } = setup(answer, { held: true });
		view.focus();
		await pause();
		cursorTo(at('add'));
		press('F1');

		view.contentDOM.blur();
		await pause();
		await answers();

		expect(open()).toEqual([]);
	});

	it.each([
		['PageDown', 100],
		['PageUp', -100],
	])('scrolls long docs with %s', async (key, by) => {
		const { view, at, press, cursorTo } = setup();
		cursorTo(at('add'));
		press('F1');
		await settle();
		const docs = view.dom.querySelector<HTMLElement>('.tinker-docs-tooltip');
		if (!docs) throw new Error('No docs on screen.');
		Object.defineProperty(docs, 'clientHeight', { value: 100 });
		Object.defineProperty(docs, 'scrollHeight', { value: 900 });
		docs.scrollTop = 300;

		expect(press(key)).toBe(true);
		expect(docs.scrollTop).toBe(300 + by);
	});

	it('leaves the page keys to the editor when the docs need no scrolling', async () => {
		const { at, press, cursorTo } = setup();
		cursorTo(at('add'));
		press('F1');
		await settle();

		expect(press('PageDown')).toBe(false);
	});
});
