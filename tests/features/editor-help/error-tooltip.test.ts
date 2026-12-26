// @vitest-environment happy-dom
import { EditorView } from '@codemirror/view';
import { describe, expect, it } from 'vitest';
import { errorTooltip } from '../../../src/features/editor-help/error-tooltip';

const view = new EditorView({ doc: 'int a = x;' });
const errors = [
	{ from: 8, to: 9, message: 'cannot find symbol\n  symbol: variable x' },
	{ from: 4, to: 9, message: 'second' },
];

describe('errorTooltip', () => {
	it('says what is wrong at the place pointed at', () => {
		const tooltip = errorTooltip(view, errors, 8);
		const dom = tooltip?.create(view).dom;
		expect([...(dom?.children ?? [])].map((line) => line.textContent)).toEqual([
			'Error: cannot find symbol\n  symbol: variable x',
			'Error: second',
		]);
		expect(dom?.className).toBe('tinker-error-tooltip');
		expect([tooltip?.pos, tooltip?.end]).toEqual([4, 9]);
	});

	it('shows nothing where there is no error', () => {
		expect(errorTooltip(view, errors, 1)).toBeNull();
	});
});
