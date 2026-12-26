import { describe, expect, it } from 'vitest';
import { BarDirectory } from '../../../src/features/block-ui';

describe('BarDirectory', () => {
	it('focuses the output of a registered bar', () => {
		const directory = new BarDirectory();
		let focused = 0;
		directory.add('a.md', 1, { focusOutput: () => (focused++, true) });
		expect(directory.focusOutput('a.md', 1)).toBe(true);
		expect(focused).toBe(1);
	});

	it('reports when there is no bar for the block', () => {
		expect(new BarDirectory().focusOutput('a.md', 0)).toBe(false);
	});

	it('forgets a bar that was removed', () => {
		const directory = new BarDirectory();
		const remove = directory.add('a.md', 0, { focusOutput: () => true });
		remove();
		expect(directory.focusOutput('a.md', 0)).toBe(false);
	});

	it('keeps other bars of the same block when one is removed', () => {
		const directory = new BarDirectory();
		const first = directory.add('a.md', 0, { focusOutput: () => true });
		let focused = 0;
		directory.add('a.md', 0, { focusOutput: () => (focused++, true) });
		first();
		expect(directory.focusOutput('a.md', 0)).toBe(true);
		expect(focused).toBe(1);
	});

	it('tries the next bar when the first cannot take focus', () => {
		const directory = new BarDirectory();
		directory.add('a.md', 0, { focusOutput: () => false });
		directory.add('a.md', 0, { focusOutput: () => true });
		expect(directory.focusOutput('a.md', 0)).toBe(true);
	});

	it('reports false when no bar can take focus', () => {
		const directory = new BarDirectory();
		directory.add('a.md', 0, { focusOutput: () => false });
		expect(directory.focusOutput('a.md', 0)).toBe(false);
	});

	it('ignores a second removal, so a newer bar of the block stays', () => {
		const directory = new BarDirectory();
		const first = directory.add('a.md', 0, { focusOutput: () => true });
		first();
		directory.add('a.md', 0, { focusOutput: () => true });
		first();
		expect(directory.focusOutput('a.md', 0)).toBe(true);
	});

	it('tells when the last bar of a block goes away', () => {
		let empty = 0;
		const directory = new BarDirectory(() => void empty++);
		const first = directory.add('a.md', 0, { focusOutput: () => true });
		const second = directory.add('a.md', 0, { focusOutput: () => true });
		first();
		expect(empty).toBe(0);
		second();
		expect(empty).toBe(1);
	});

	it('knows whether a block has a bar', () => {
		const directory = new BarDirectory();
		const remove = directory.add('a.md', 0, { focusOutput: () => true });
		expect(directory.has('a.md', 0)).toBe(true);
		remove();
		expect(directory.has('a.md', 0)).toBe(false);
	});

	it('asks for one later check however many blocks lose their last bar', () => {
		const deferred: (() => void)[] = [];
		let empty = 0;
		const directory = new BarDirectory(
			() => void empty++,
			(run) => void deferred.push(run),
		);
		directory.add('a.md', 0, { focusOutput: () => true })();
		directory.add('a.md', 1, { focusOutput: () => true })();
		directory.add('b.md', 0, { focusOutput: () => true })();
		expect(empty).toBe(0);
		expect(deferred).toHaveLength(1);
		deferred[0]?.();
		expect(empty).toBe(1);
		directory.add('a.md', 0, { focusOutput: () => true })();
		expect(deferred).toHaveLength(2);
	});
});
