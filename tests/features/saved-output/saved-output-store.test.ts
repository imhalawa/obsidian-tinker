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
	it('is a fixed fingerprint, so saved output stays valid across versions', () => {
		expect(hashCode('a')).toBe('ca978112ca1bbdca');
	});

	it('differs for different code', () => {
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
		const store = new SavedOutputStore({ maxBytesPerBlock: 140, maxBytesTotal: 100_000 });
		store.save('a.md', 0, {
			...entry('x'),
			lines: ['aaaa', 'bbbb', 'cccc'].map((text) => ({ stream: 'stdout' as const, text })),
		});
		expect(store.find('a.md', 0, 'h1')?.entry.lines.map((line) => line.text)).toEqual([
			'bbbb',
			'cccc',
		]);
	});

	it('counts the whole json of a line, not only its text', () => {
		const store = new SavedOutputStore({ maxBytesPerBlock: 100, maxBytesTotal: 100_000 });
		store.save('a.md', 0, {
			...entry('x'),
			lines: Array.from({ length: 50 }, () => ({ stream: 'stdout' as const, text: 'x' })),
		});
		expect(store.find('a.md', 0, 'h1')?.entry.lines.length).toBeLessThan(5);
	});

	it('keeps the end of a single line that alone is over the block limit', () => {
		const store = new SavedOutputStore({ maxBytesPerBlock: 110, maxBytesTotal: 100_000 });
		store.save('a.md', 0, entry('abcdefghijklmnopqrstuvwxyz0123456789'));
		const text = store.find('a.md', 0, 'h1')?.entry.lines[0]?.text ?? '';
		expect(text.length).toBeGreaterThan(0);
		expect(text.length).toBeLessThan(36);
		expect('abcdefghijklmnopqrstuvwxyz0123456789'.endsWith(text)).toBe(true);
	});

	it('keeps an earlier line when the last line has no room for even one character', () => {
		const store = new SavedOutputStore({ maxBytesPerBlock: 99, maxBytesTotal: 100_000 });
		store.save('a.md', 0, {
			...entry('x'),
			lines: ['a', 'b', '😀'].map((text) => ({ stream: 'stdout' as const, text })),
		});
		expect(store.find('a.md', 0, 'h1')?.entry.lines.map((line) => line.text)).toEqual(['b']);
	});

	it('saves nothing for a block when its own fields are over the block limit', () => {
		const store = new SavedOutputStore({ maxBytesPerBlock: 50, maxBytesTotal: 100_000 });
		store.save('a.md', 0, entry('x'));
		expect(store.find('a.md', 0, 'h1')).toBeNull();
		expect(store.toData().notes).toEqual({});
	});

	it('forgets the earlier output of a block when the new output cannot be saved', () => {
		const store = new SavedOutputStore({ maxBytesPerBlock: 70, maxBytesTotal: 100_000 });
		store.save('a.md', 0, entry('x'));
		store.save('a.md', 0, { ...entry('y'), signal: 'SIGKILL' });
		expect(store.find('a.md', 0, 'h1')).toBeNull();
	});

	it('saves an entry without lines when only its own fields fit the block limit', () => {
		const store = new SavedOutputStore({ maxBytesPerBlock: 68, maxBytesTotal: 100_000 });
		store.save('a.md', 0, entry('x'));
		expect(store.find('a.md', 0, 'h1')?.entry.lines).toEqual([]);
	});

	it('drops the oldest saved blocks when the total limit is passed', () => {
		const store = new SavedOutputStore({ maxBytesPerBlock: 1000, maxBytesTotal: 150 });
		store.save('a.md', 0, entry('aaaaaa', 'h', 1));
		store.save('b.md', 0, entry('bbbbbb', 'h', 2));
		expect(store.find('a.md', 0, 'h')).toBeNull();
		expect(store.find('b.md', 0, 'h')).not.toBeNull();
	});

	it('never drops the output that was just saved, even with an older timestamp', () => {
		const store = new SavedOutputStore({ maxBytesPerBlock: 1000, maxBytesTotal: 150 });
		store.save('a.md', 0, entry('aaaaaa', 'h', 5));
		store.save('b.md', 0, entry('bbbbbb', 'h', 1));
		expect(store.find('b.md', 0, 'h')).not.toBeNull();
		expect(store.find('a.md', 0, 'h')).toBeNull();
	});

	it('keeps whole characters when it cuts a very long line', () => {
		const store = new SavedOutputStore();
		store.save('a.md', 0, entry('😀'.repeat(60_000)));
		const text = store.find('a.md', 0, 'h1')?.entry.lines[0]?.text ?? '';
		expect(text.length).toBeGreaterThan(0);
		expect(text.startsWith('😀')).toBe(true);
		expect(text.length % 2).toBe(0);
	});

	it('keeps the whole entry, not only its lines, inside the block limit', () => {
		const limit = 300;
		const store = new SavedOutputStore({ maxBytesPerBlock: limit, maxBytesTotal: 100_000 });
		store.save('a.md', 0, {
			...entry('x'),
			lines: Array.from({ length: 50 }, () => ({ stream: 'stdout' as const, text: 'xxxx' })),
		});
		const saved = store.find('a.md', 0, 'h1')?.entry;
		expect(Buffer.byteLength(JSON.stringify(saved))).toBeLessThanOrEqual(limit);
		store.save('b.md', 0, entry('y'.repeat(1000)));
		const single = store.find('b.md', 0, 'h1')?.entry;
		expect(Buffer.byteLength(JSON.stringify(single))).toBeLessThanOrEqual(limit);
	});

	it('measures the whole saved json against the total limit', () => {
		const limit = 330;
		const store = new SavedOutputStore({ maxBytesPerBlock: 1000, maxBytesTotal: limit });
		for (let number = 0; number < 6; number++)
			store.save(`note-${number}.md`, 0, entry('aaaaaa', 'h', number));
		expect(Buffer.byteLength(JSON.stringify(store.toData()))).toBeLessThanOrEqual(limit);
		expect(store.find('note-5.md', 0, 'h')).not.toBeNull();
	});

	it('checks the total limit again after a rename to a longer path', () => {
		const limit = 400;
		const store = new SavedOutputStore({ maxBytesPerBlock: 1000, maxBytesTotal: limit });
		store.save('a.md', 0, entry('aaaaaa', 'h', 1));
		store.save('b.md', 0, entry('bbbbbb', 'h', 2));
		store.rename('b.md', `${'long/'.repeat(30)}b.md`);
		expect(Buffer.byteLength(JSON.stringify(store.toData()))).toBeLessThanOrEqual(limit);
	});

	it('keeps the moved output when a rename to a longer path passes the total limit', () => {
		const store = new SavedOutputStore({ maxBytesPerBlock: 1000, maxBytesTotal: 400 });
		store.save('a.md', 0, entry('aaaaaa', 'h', 5));
		store.save('b.md', 0, entry('bbbbbb', 'h', 1));
		const longPath = `${'long/'.repeat(30)}b.md`;
		store.rename('b.md', longPath);
		expect(store.find(longPath, 0, 'h')).not.toBeNull();
		expect(store.find('a.md', 0, 'h')).toBeNull();
	});

	it('ends within the total limit when every output moved with a renamed folder', () => {
		const size = (store: SavedOutputStore): number =>
			Buffer.byteLength(JSON.stringify(store.toData()));
		const probe = new SavedOutputStore();
		probe.save('dir/a.md', 0, entry('aaaaaa', 'h', 1));
		probe.save('dir/b.md', 0, entry('bbbbbb', 'h', 2));
		const limit = size(probe) + 20;
		const store = new SavedOutputStore({ maxBytesPerBlock: 1000, maxBytesTotal: limit });
		store.save('dir/a.md', 0, entry('aaaaaa', 'h', 1));
		store.save('dir/b.md', 0, entry('bbbbbb', 'h', 2));
		store.rename('dir', 'a-much-longer-folder-name');
		expect(size(store)).toBeLessThanOrEqual(limit);
	});

	it('keeps one line of output that fits the block limit exactly', () => {
		const exact = Buffer.byteLength(JSON.stringify(entry('x')));
		const store = new SavedOutputStore({ maxBytesPerBlock: exact, maxBytesTotal: 100_000 });
		store.save('a.md', 0, entry('x'));
		expect(store.find('a.md', 0, 'h1')?.entry.lines.map((line) => line.text)).toEqual(['x']);
	});

	it('keeps several lines of output that fit the block limit exactly', () => {
		const full: SavedEntry = {
			...entry('x'),
			lines: ['aaaa', 'bbbb', 'cccc'].map((text) => ({ stream: 'stdout' as const, text })),
		};
		const exact = Buffer.byteLength(JSON.stringify(full));
		const store = new SavedOutputStore({ maxBytesPerBlock: exact, maxBytesTotal: 100_000 });
		store.save('a.md', 0, full);
		expect(store.find('a.md', 0, 'h1')?.entry.lines.map((line) => line.text)).toEqual([
			'aaaa',
			'bbbb',
			'cccc',
		]);
	});

	it('cuts a long line so the saved entry fills the block limit exactly', () => {
		const limit = Buffer.byteLength(JSON.stringify(entry('abcde')));
		const store = new SavedOutputStore({ maxBytesPerBlock: limit, maxBytesTotal: 100_000 });
		store.save('a.md', 0, entry('0123456789abcde'));
		const kept = store.find('a.md', 0, 'h1')?.entry;
		expect(kept?.lines.map((line) => line.text)).toEqual(['abcde']);
		expect(Buffer.byteLength(JSON.stringify(kept))).toBe(limit);
	});

	it('does not change stored output when the caller changes what it passed or got', () => {
		const store = new SavedOutputStore();
		const saved = entry('x');
		store.save('a.md', 0, saved);
		saved.lines[0] = { stream: 'stderr', text: 'changed' };
		const found = store.find('a.md', 0, 'h1');
		found?.entry.lines.push({ stream: 'stdout', text: 'extra' });
		expect(store.find('a.md', 0, 'h1')?.entry.lines).toEqual([{ stream: 'stdout', text: 'x' }]);
	});

	it('replaces output already saved at the new path on rename', () => {
		const store = new SavedOutputStore();
		store.save('a.md', 0, entry('old'));
		store.save('b.md', 0, entry('new'));
		store.rename('b.md', 'a.md');
		expect(store.find('a.md', 0, 'h1')?.entry.lines[0]?.text).toBe('new');
	});

	it('moves the output of every note in a renamed folder', () => {
		const store = new SavedOutputStore();
		store.save('dir/a.md', 0, entry('x'));
		store.save('dir/sub/b.md', 1, entry('y'));
		store.save('dirty/c.md', 0, entry('z'));
		store.rename('dir', 'moved');
		expect(store.find('moved/a.md', 0, 'h1')).not.toBeNull();
		expect(store.find('moved/sub/b.md', 1, 'h1')).not.toBeNull();
		expect(store.find('dir/a.md', 0, 'h1')).toBeNull();
		expect(store.find('dirty/c.md', 0, 'h1')).not.toBeNull();
	});

	it('removes the output of every note in a deleted folder', () => {
		const store = new SavedOutputStore();
		store.save('dir/a.md', 0, entry('x'));
		store.save('dirty/c.md', 0, entry('z'));
		store.removeNote('dir');
		expect(store.find('dir/a.md', 0, 'h1')).toBeNull();
		expect(store.find('dirty/c.md', 0, 'h1')).not.toBeNull();
	});

	it('ignores a rename of a path with no saved output', () => {
		const store = new SavedOutputStore();
		store.rename('none.md', 'other.md');
		expect(store.toData()).toEqual({ version: 1, notes: {} });
	});

	it('keeps good entries and drops bad ones from loaded data', () => {
		const good = entry('x');
		const data = {
			version: 1,
			notes: {
				'a.md': {
					'0': good,
					'1': { codeHash: 1 },
					x: good,
					'': good,
					'-1': good,
					'1.5': good,
				},
			},
		};
		expect(SavedOutputStore.fromData(data).toData()).toEqual({
			version: 1,
			notes: { 'a.md': { '0': good } },
		});
	});

	it('applies the limits to data it loads', () => {
		const big = {
			...entry('x'),
			lines: Array.from({ length: 100 }, () => ({ stream: 'stdout', text: 'xxxxxxxx' })),
		};
		const loaded = SavedOutputStore.fromData(
			{ version: 1, notes: { 'a.md': { '0': big } } },
			{ maxBytesPerBlock: 200, maxBytesTotal: 100_000 },
		);
		expect(loaded.find('a.md', 0, 'h1')?.entry.lines.length).toBeLessThan(10);
	});

	it('keeps a signal and drops an entry whose signal is not text', () => {
		const good = { ...entry('x'), signal: 'SIGSEGV' };
		const bad = { ...entry('x'), signal: 9 };
		const loaded = SavedOutputStore.fromData({
			version: 1,
			notes: { 'a.md': { '0': good, '1': bad } },
		});
		expect(loaded.find('a.md', 0, 'h1')?.entry.signal).toBe('SIGSEGV');
		expect(loaded.find('a.md', 1, 'h1')).toBeNull();
	});

	it('keeps an outcome and drops an entry whose outcome is unknown', () => {
		const good = { ...entry('x'), exitCode: null, outcome: 'interrupted' };
		const bad = { ...entry('x'), exitCode: null, outcome: 'exploded' };
		const loaded = SavedOutputStore.fromData({
			version: 1,
			notes: { 'a.md': { '0': good, '1': bad } },
		});
		expect(loaded.find('a.md', 0, 'h1')?.entry.outcome).toBe('interrupted');
		expect(loaded.find('a.md', 1, 'h1')).toBeNull();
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
