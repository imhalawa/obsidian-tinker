import { describe, expect, it } from 'vitest';
import { encodeMessage } from '../../../src/features/session';

describe('encodeMessage', () => {
	it('writes run as one JSON line ending in a newline', () => {
		expect(encodeMessage({ type: 'run', id: 'b1', code: 'print(1)' })).toBe(
			'{"type":"run","id":"b1","code":"print(1)"}\n',
		);
	});

	it('writes input', () => {
		expect(encodeMessage({ type: 'input', text: 'yes' })).toBe(
			'{"type":"input","text":"yes"}\n',
		);
	});

	it('writes end-input', () => {
		expect(encodeMessage({ type: 'end-input' })).toBe('{"type":"end-input"}\n');
	});

	it('writes interrupt', () => {
		expect(encodeMessage({ type: 'interrupt' })).toBe('{"type":"interrupt"}\n');
	});

	it('escapes newlines and line separators inside text', () => {
		const line = encodeMessage({ type: 'run', id: 'a', code: 'a\nb\r\nc\u2028d\u2029e' });
		expect(line.slice(0, -1)).not.toMatch(/[\n\r\u2028\u2029]/);
		expect(line.endsWith('\n')).toBe(true);
		expect(JSON.parse(line)).toEqual({ type: 'run', id: 'a', code: 'a\nb\r\nc\u2028d\u2029e' });
	});

	it('round-trips text with a newline', () => {
		const line = encodeMessage({ type: 'input', text: 'x\ny' });
		expect(JSON.parse(line.trimEnd())).toEqual({ type: 'input', text: 'x\ny' });
	});
});
