import { describe, expect, it } from 'vitest';
import { hashCode, SavedOutputStore, type SavedEntry } from '../../../src/features/saved-output';

const entry = (text: string, hash = 'h1', savedAt = 1): SavedEntry => ({
	codeHash: hash,
	exitCode: 0,
	durationMs: 5,
	savedAt,
	lines: [{ stream: 'stdout', text }],
});

describe('hashCode', () => {
	it('is the same for the same code and different for different code', () => {
		expect(hashCode('a')).toBe(hashCode('a'));
		expect(hashCode('a')).not.toBe(hashCode('b'));
	});

	it('does not change when only the line endings differ', () => {
		expect(hashCode('a\r\nb')).toBe(hashCode('a\nb'));
	});
});

describe('SavedOutputStore', () => {
	it('returns nothing for a block that never ran', () => {
		expect(new SavedOutputStore().find('a.md', 0, 'h1')).toBeNull();
	});

	it('returns saved output for the same code as current', () => {
		const store = new SavedOutputStore();
		store.save('a.md', 0, entry('x'));
		expect(store.find('a.md', 0, 'h1')).toEqual({ entry: entry('x'), olderCode: false });
	});

	it('marks output as from older code when the code changed', () => {
		const store = new SavedOutputStore();
		store.save('a.md', 0, entry('x'));
		expect(store.find('a.md', 0, 'other')?.olderCode).toBe(true);
	});

	it('keeps blocks and notes apart', () => {
		const store = new SavedOutputStore();
		store.save('a.md', 0, entry('a0'));
		store.save('a.md', 1, entry('a1'));
		store.save('b.md', 0, entry('b0'));
		expect(store.find('a.md', 1, 'h1')?.entry.lines[0]?.text).toBe('a1');
		expect(store.find('b.md', 0, 'h1')?.entry.lines[0]?.text).toBe('b0');
	});

	it('replaces the earlier output of a block', () => {
		const store = new SavedOutputStore();
		store.save('a.md', 0, entry('old'));
		store.save('a.md', 0, entry('new'));
		expect(store.find('a.md', 0, 'h1')?.entry.lines[0]?.text).toBe('new');
	});

	it('forgets a block', () => {
		const store = new SavedOutputStore();
		store.save('a.md', 0, entry('x'));
		store.forget('a.md', 0);
		expect(store.find('a.md', 0, 'h1')).toBeNull();
	});

	it('moves saved output when a note is renamed', () => {
		const store = new SavedOutputStore();
		store.save('a.md', 0, entry('x'));
		store.rename('a.md', 'b.md');
		expect(store.find('a.md', 0, 'h1')).toBeNull();
		expect(store.find('b.md', 0, 'h1')?.entry.lines[0]?.text).toBe('x');
	});

	it('removes saved output when a note is deleted', () => {
		const store = new SavedOutputStore();
		store.save('a.md', 0, entry('x'));
		store.removeNote('a.md');
		expect(store.find('a.md', 0, 'h1')).toBeNull();
	});

	it('removes saved output of blocks past the last block of a note', () => {
		const store = new SavedOutputStore();
		store.save('a.md', 0, entry('x'));
		store.save('a.md', 1, entry('y'));
		store.save('a.md', 2, entry('z'));
		store.keepBlocks('a.md', 1);
		expect(store.find('a.md', 0, 'h1')).not.toBeNull();
		expect(store.find('a.md', 1, 'h1')).toBeNull();
		expect(store.find('a.md', 2, 'h1')).toBeNull();
	});

	it('cuts one block to its last lines that fit the byte limit', () => {
		const store = new SavedOutputStore({ maxBytesPerBlock: 10, maxBytesTotal: 1000 });
		store.save('a.md', 0, {
			...entry('x'),
			lines: ['aaaa', 'bbbb', 'cccc'].map((text) => ({ stream: 'stdout' as const, text })),
		});
		expect(store.find('a.md', 0, 'h1')?.entry.lines.map((line) => line.text)).toEqual([
			'bbbb',
			'cccc',
		]);
	});

	it('drops the oldest saved blocks when the total limit is passed', () => {
		const store = new SavedOutputStore({ maxBytesPerBlock: 100, maxBytesTotal: 10 });
		store.save('a.md', 0, entry('aaaaaa', 'h', 1));
		store.save('b.md', 0, entry('bbbbbb', 'h', 2));
		expect(store.find('a.md', 0, 'h')).toBeNull();
		expect(store.find('b.md', 0, 'h')).not.toBeNull();
	});

	it('survives a round trip through json', () => {
		const store = new SavedOutputStore();
		store.save('a.md', 0, entry('x'));
		const copy = SavedOutputStore.fromData(JSON.parse(JSON.stringify(store.toData())));
		expect(copy.find('a.md', 0, 'h1')?.entry).toEqual(entry('x'));
	});

	it.each([
		['null', null],
		['a number', 5],
		['an array', []],
		['wrong version', { version: 99, notes: {} }],
		['notes of the wrong type', { version: 1, notes: 5 }],
		['a bad entry', { version: 1, notes: { 'a.md': { '0': { codeHash: 1 } } } }],
	])('starts empty from %s', (_name, data) => {
		expect(SavedOutputStore.fromData(data).toData()).toEqual({ version: 1, notes: {} });
	});
});
