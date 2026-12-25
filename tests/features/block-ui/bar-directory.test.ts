import { describe, expect, it } from 'vitest';
import { BarDirectory } from '../../../src/features/block-ui';

describe('BarDirectory', () => {
	it('focuses the output of a registered bar', () => {
		const directory = new BarDirectory();
		let focused = 0;
		directory.add('a.md', 1, { focusOutput: () => void focused++ });
		expect(directory.focusOutput('a.md', 1)).toBe(true);
		expect(focused).toBe(1);
	});

	it('reports when there is no bar for the block', () => {
		expect(new BarDirectory().focusOutput('a.md', 0)).toBe(false);
	});

	it('forgets a bar that was removed', () => {
		const directory = new BarDirectory();
		const remove = directory.add('a.md', 0, { focusOutput: () => undefined });
		remove();
		expect(directory.focusOutput('a.md', 0)).toBe(false);
	});

	it('keeps other bars of the same block when one is removed', () => {
		const directory = new BarDirectory();
		const first = directory.add('a.md', 0, { focusOutput: () => undefined });
		let focused = 0;
		directory.add('a.md', 0, { focusOutput: () => void focused++ });
		first();
		expect(directory.focusOutput('a.md', 0)).toBe(true);
		expect(focused).toBe(1);
	});
});
