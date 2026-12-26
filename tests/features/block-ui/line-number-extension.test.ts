// @vitest-environment happy-dom
import { EditorState } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import { EditorView } from '@codemirror/view';
import {
	createLineNumberExtension,
	createLineNumberRefresh,
	numberedLineDecorations,
} from '../../../src/features/block-ui/line-number-extension';
import { parseSettings } from '../../../src/features/settings';
import { defaultLanguages } from '../../../src/features/language-map';

const note = 'text\n```python\na = 1\nb = 2\n```\n';

function lines(options: { showLineNumbers?: boolean; wrapLines?: boolean } = {}) {
	const state = EditorState.create({ doc: note });
	const found: { from: number; attributes: Record<string, string> }[] = [];
	const set = numberedLineDecorations(state, {
		languages: defaultLanguages('linux'),
		showLineNumbers: options.showLineNumbers ?? true,
		wrapLines: options.wrapLines ?? true,
	});
	set.between(0, state.doc.length, (from, _to, value) => {
		found.push({
			from,
			attributes: (value.spec as { attributes: Record<string, string> }).attributes,
		});
	});
	return { found, state };
}

describe('numberedLineDecorations', () => {
	it('numbers each code line, starting at the start of that line', () => {
		const { found, state } = lines();
		expect(found.map((item) => item.from)).toEqual([
			state.doc.line(3).from,
			state.doc.line(4).from,
		]);
		expect(found.map((item) => item.attributes['data-tinker-line'])).toEqual(['1', '2']);
	});

	it('leaves out the numbers when they are turned off', () => {
		const { found } = lines({ showLineNumbers: false });
		expect(found).toHaveLength(2);
		expect(found[0]?.attributes['data-tinker-line']).toBeUndefined();
	});

	it('keeps lines whole when wrapping is off', () => {
		expect(lines({ wrapLines: false }).found[0]?.attributes['class']).toContain(
			'tinker-code-nowrap',
		);
		expect(lines().found[0]?.attributes['class']).not.toContain('tinker-code-nowrap');
	});

	it('gives every line the width of the longest one when wrapping is off', () => {
		const wide = 'text\n```python\na\nbbbbbb\n```\n';
		const state = EditorState.create({ doc: wide });
		const styles: string[] = [];
		numberedLineDecorations(state, {
			languages: defaultLanguages('linux'),
			showLineNumbers: true,
			wrapLines: false,
		}).between(0, state.doc.length, (_from, _to, value) => {
			styles.push(
				(value.spec as { attributes: Record<string, string> }).attributes['style'] ?? '',
			);
		});
		expect(styles).toEqual(['--tinker-code-width: 6ch', '--tinker-code-width: 6ch']);
	});

	it('sets no width when lines wrap', () => {
		expect(lines().found[0]?.attributes['style']).toBeUndefined();
	});

	it('does not touch the fence lines or the text around the block', () => {
		const { found, state } = lines();
		const marked = found.map((item) => state.doc.lineAt(item.from).number);
		expect(marked).not.toContain(1);
		expect(marked).not.toContain(2);
		expect(marked).not.toContain(5);
	});

	describe('in an editor', () => {
		const settings = () => parseSettings({}, 'linux');
		const count = (isNote: boolean) => {
			const field = createLineNumberExtension(settings, () => isNote);
			const state = EditorState.create({ doc: note, extensions: [field] });
			let found = 0;
			state.field(field).between(0, state.doc.length, () => void found++);
			return found;
		};

		it('numbers a note', () => {
			expect(count(true)).toBe(2);
		});

		it('leaves an editor that has no note alone', () => {
			expect(count(false)).toBe(0);
		});
	});

	describe('when the settings change', () => {
		const attributeOf = (view: EditorView) => {
			const line = view.dom.ownerDocument.querySelector('.tinker-code-line');
			return line?.getAttribute('data-tinker-line') ?? null;
		};

		it('redraws the numbers without rebuilding the editor', () => {
			const settings = parseSettings({}, 'linux');
			let listener = () => {};
			const field = createLineNumberExtension(
				() => settings,
				() => true,
			);
			const parent = document.createElement('div');
			document.body.append(parent);
			const view = new EditorView({
				doc: note,
				parent,
				extensions: [
					field,
					createLineNumberRefresh((onChange) => {
						listener = onChange;
						return () => {
							listener = () => {};
						};
					}),
				],
			});
			expect(attributeOf(view)).toBe('1');
			settings.showLineNumbers = false;
			listener();
			expect(attributeOf(view)).toBeNull();
			view.destroy();
		});
	});
});
