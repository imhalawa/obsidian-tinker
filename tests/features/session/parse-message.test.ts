import { describe, expect, it } from 'vitest';
import { parseMessage } from '../../../src/features/session';

describe('parseMessage', () => {
	it.each([
		['ready', '{"type":"ready"}', { type: 'ready' }],
		['need-input', '{"type":"need-input"}', { type: 'need-input' }],
		['clear', '{"type":"clear"}', { type: 'clear' }],
		[
			'out on stdout',
			'{"type":"out","stream":"stdout","text":"hi\\n"}',
			{ type: 'out', stream: 'stdout', text: 'hi\n' },
		],
		[
			'out on stderr',
			'{"type":"out","stream":"stderr","text":"x"}',
			{ type: 'out', stream: 'stderr', text: 'x' },
		],
		[
			'value with a bundle',
			'{"type":"value","bundle":{"text/plain":"3","image/png":"AAAA"}}',
			{ type: 'value', bundle: { 'text/plain': '3', 'image/png': 'AAAA' } },
		],
		[
			'show with a bundle',
			'{"type":"show","bundle":{"text/html":"<b>x</b>"}}',
			{ type: 'show', bundle: { 'text/html': '<b>x</b>' } },
		],
		[
			'error with a line',
			'{"type":"error","kind":"ZeroDivisionError","line":4,"text":"boom"}',
			{ type: 'error', kind: 'ZeroDivisionError', line: 4, text: 'boom' },
		],
		[
			'error without a line',
			'{"type":"error","kind":"SyntaxError","text":"bad"}',
			{ type: 'error', kind: 'SyntaxError', text: 'bad' },
		],
		[
			'done with all fields',
			'{"type":"done","id":"b1","ok":true,"n":3,"ms":12}',
			{ type: 'done', id: 'b1', ok: true, n: 3, ms: 12 },
		],
		['done with only ok', '{"type":"done","ok":false}', { type: 'done', ok: false }],
		['unknown extra fields', '{"type":"ready","extra":{"a":1},"more":[1]}', { type: 'ready' }],
	])('accepts %s', (_name, line, message) => {
		expect(parseMessage(line)).toEqual({ ok: true, message });
	});

	it.each([
		['text that is not JSON', 'hello', 'not-json'],
		['an empty line', '', 'not-json'],
		['JSON that is an array', '[1]', 'bad-shape'],
		['JSON null', 'null', 'bad-shape'],
		['JSON that is a string', '"ready"', 'bad-shape'],
		['no type', '{"text":"x"}', 'bad-shape'],
		['a type that is not a string', '{"type":3}', 'bad-shape'],
		['an unknown type', '{"type":"explode"}', 'unknown-type'],
		['a message that only Tinker sends', '{"type":"interrupt"}', 'unknown-type'],
		['out with a number as text', '{"type":"out","stream":"stdout","text":5}', 'bad-text'],
		['out with no text', '{"type":"out","stream":"stdout"}', 'bad-text'],
		['out with an unknown stream', '{"type":"out","stream":"stdin","text":"x"}', 'bad-shape'],
		['value with no bundle', '{"type":"value"}', 'bad-shape'],
		['value with a bundle array', '{"type":"value","bundle":["a"]}', 'bad-shape'],
		['bundle data that is not text', '{"type":"show","bundle":{"text/plain":1}}', 'bad-text'],
		[
			'error with a text that is not a string',
			'{"type":"error","kind":"E","text":null}',
			'bad-text',
		],
		['error with no kind', '{"type":"error","text":"x"}', 'bad-text'],
		[
			'error line that is not a number',
			'{"type":"error","kind":"E","line":"3","text":"x"}',
			'bad-shape',
		],
		['done with ok that is not a boolean', '{"type":"done","ok":"yes"}', 'bad-shape'],
		['done with no ok', '{"type":"done"}', 'bad-shape'],
		['done with an id that is not a string', '{"type":"done","ok":true,"id":1}', 'bad-text'],
	])('rejects %s', (_name, line, reason) => {
		expect(parseMessage(line)).toEqual({ ok: false, reason });
	});

	it('rejects a line over the limit before parsing it', () => {
		const line = '{"type":"ready"}' + ' '.repeat(20);
		expect(parseMessage(line, 10)).toEqual({ ok: false, reason: 'too-long' });
	});

	it('accepts a line exactly at the limit', () => {
		expect(parseMessage('{"type":"ready"}', 16)).toEqual({
			ok: true,
			message: { type: 'ready' },
		});
	});

	it('never throws on odd input', () => {
		for (const line of [
			'{',
			'{"type":',
			'\u0000',
			'{"type":"out","text":{}}',
			'9'.repeat(5000),
		]) {
			expect(() => parseMessage(line)).not.toThrow();
		}
	});
});

describe('parseMessage hostile input', () => {
	it('rejects a bundle with a __proto__ key', () => {
		const line = '{"type":"value","bundle":{"__proto__":"x"}}';
		expect(parseMessage(line)).toEqual({ ok: false, reason: 'bad-shape' });
	});

	it('rejects negative or fractional counts', () => {
		expect(parseMessage('{"type":"done","ok":true,"n":-1}').ok).toBe(false);
		expect(parseMessage('{"type":"done","ok":true,"ms":1.5}').ok).toBe(false);
		expect(parseMessage('{"type":"error","kind":"x","text":"t","line":-2}').ok).toBe(false);
	});
});
