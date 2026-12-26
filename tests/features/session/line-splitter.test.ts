import { describe, expect, it } from 'vitest';
import { createLineSplitter } from '../../../src/features/session';

describe('createLineSplitter', () => {
	it('returns complete lines from one chunk', () => {
		const splitter = createLineSplitter(100);
		expect(splitter.push('a\nb\n')).toEqual([
			{ kind: 'line', line: 'a' },
			{ kind: 'line', line: 'b' },
		]);
	});

	it('keeps a partial last line until its newline arrives', () => {
		const splitter = createLineSplitter(100);
		expect(splitter.push('a\nb')).toEqual([{ kind: 'line', line: 'a' }]);
		expect(splitter.push('c')).toEqual([]);
		expect(splitter.push('d\n')).toEqual([{ kind: 'line', line: 'bcd' }]);
	});

	it('strips a carriage return before the newline', () => {
		const splitter = createLineSplitter(100);
		expect(splitter.push('a\r\nb\r\n')).toEqual([
			{ kind: 'line', line: 'a' },
			{ kind: 'line', line: 'b' },
		]);
	});

	it('handles a CRLF split across two chunks', () => {
		const splitter = createLineSplitter(100);
		expect(splitter.push('a\r')).toEqual([]);
		expect(splitter.push('\nb\n')).toEqual([
			{ kind: 'line', line: 'a' },
			{ kind: 'line', line: 'b' },
		]);
	});

	it('returns empty lines as they are', () => {
		const splitter = createLineSplitter(100);
		expect(splitter.push('\n\n')).toEqual([
			{ kind: 'line', line: '' },
			{ kind: 'line', line: '' },
		]);
	});

	it('flags a line over the limit and carries on with the next one', () => {
		const splitter = createLineSplitter(5);
		expect(splitter.push('123456789\nok\n')).toEqual([
			{ kind: 'too-long' },
			{ kind: 'line', line: 'ok' },
		]);
	});

	it('accepts a line exactly at the limit', () => {
		const splitter = createLineSplitter(5);
		expect(splitter.push('12345\n')).toEqual([{ kind: 'line', line: '12345' }]);
	});

	it('flags a long line spread over many chunks once, and drops its pieces', () => {
		const splitter = createLineSplitter(5);
		expect(splitter.push('123')).toEqual([]);
		expect(splitter.push('456')).toEqual([]);
		expect(splitter.push('789')).toEqual([]);
		expect(splitter.pendingLength()).toBe(0);
		expect(splitter.push('0\nok\n')).toEqual([
			{ kind: 'too-long' },
			{ kind: 'line', line: 'ok' },
		]);
	});

	it('never holds more than the limit while waiting for a newline', () => {
		const splitter = createLineSplitter(10);
		for (let index = 0; index < 1000; index++) {
			splitter.push('xxxxxxxxxxxx');
			expect(splitter.pendingLength()).toBeLessThanOrEqual(10);
		}
	});

	it('counts a carriage return before the newline outside the limit', () => {
		const splitter = createLineSplitter(5);
		expect(splitter.push('12345\r\n')).toEqual([{ kind: 'line', line: '12345' }]);
	});
});

describe('end of stream', () => {
	it('returns a last line that had no newline', () => {
		const splitter = createLineSplitter();
		splitter.push('{"type":"ready"}');
		expect(splitter.end()).toEqual([{ kind: 'line', line: '{"type":"ready"}' }]);
		expect(splitter.end()).toEqual([]);
	});

	it('reports a long line that was still being dropped', () => {
		const splitter = createLineSplitter(5);
		splitter.push('abcdefghijkl');
		expect(splitter.end()).toEqual([{ kind: 'too-long' }]);
	});
});

describe('oversized chunks', () => {
	it('drops a long line without joining it with the pending text', () => {
		const splitter = createLineSplitter(5);
		splitter.push('123');
		const events = splitter.push(`${'x'.repeat(65536)}\nok\n`);
		expect(events).toEqual([{ kind: 'too-long' }, { kind: 'line', line: 'ok' }]);
		expect(splitter.pendingLength()).toBe(0);
	});
});

describe('one huge chunk without a newline', () => {
	it('is dropped without being held', () => {
		const splitter = createLineSplitter(5);
		expect(splitter.push('x'.repeat(65536))).toEqual([]);
		expect(splitter.pendingLength()).toBe(0);
		expect(splitter.push('\nok\n')).toEqual([
			{ kind: 'too-long' },
			{ kind: 'line', line: 'ok' },
		]);
	});
});
