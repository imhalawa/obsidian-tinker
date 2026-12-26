import { describe, expect, it } from 'vitest';
import { createStderrTail } from '../../../src/features/session/stderr-tail';

describe('stderr tail', () => {
	it('gives the last lines, oldest first, without empty ones', () => {
		const tail = createStderrTail(1000);
		tail.push('one\ntwo\n\nthree\n');
		expect(tail.lines(2)).toEqual(['two', 'three']);
		expect(tail.lines(10)).toEqual(['one', 'two', 'three']);
	});

	it('joins a line that arrives in pieces', () => {
		const tail = createStderrTail(1000);
		tail.push('Trace');
		tail.push('back\r\nlast');
		expect(tail.lines(5)).toEqual(['Traceback', 'last']);
	});

	it('forgets the oldest text and never reports a line that was cut in half', () => {
		const tail = createStderrTail(20);
		tail.push('aaaaaaaaaa\nbbbbbbbbbb\ncccccccccc\n');
		expect(tail.lines(10)).toEqual(['cccccccccc']);
	});

	it('has no lines before anything was written', () => {
		expect(createStderrTail(10).lines(5)).toEqual([]);
	});
});
