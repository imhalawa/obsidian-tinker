import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { FromDriverMessage } from '../../../src/features/session';
import { javaDriverPath, startJavaDriver, type JavaDriver } from '../../support/java-driver';

const started: JavaDriver[] = [];
afterEach(async () => {
	await Promise.all(started.splice(0).map((driver) => driver.stop()));
});

async function startReady(): Promise<JavaDriver> {
	const driver = startJavaDriver();
	started.push(driver);
	await driver.waitFor((message) => message.type === 'ready');
	return driver;
}

const doneOf = (messages: readonly FromDriverMessage[]) =>
	messages.flatMap((message) => (message.type === 'done' ? [message] : []));

/** Sends a hand-written line and returns the `done` that answers it. */
async function runRaw(driver: JavaDriver, line: string, id: string): Promise<FromDriverMessage> {
	const since = driver.messages.length;
	driver.sendRaw(`${line}\n`);
	return driver.waitFor((message) => message.type === 'done' && message.id === id, since);
}

const ids: readonly (readonly [string, string])[] = [
	['plain text', 'block-1'],
	['quotes and backslashes', 'say "hi" \\ \\\\ "'],
	['slashes', 'a/b\\/c'],
	['control characters', 'tab\tnew\nline\rreturn\b\f\u0001\u001f\u007f'],
	['an accent, a check mark and an emoji', 'é ✓ 😀 日本語'],
	['line and paragraph separators', 'a\u2028b\u2029c'],
	['a null character', 'a\u0000b'],
	['a lone surrogate', 'a\ud800b\udc00c'],
	['one million characters', 'x'.repeat(1 << 20)],
	['one million accents', 'é'.repeat(1 << 20)],
	['half a million emoji', '😀'.repeat(1 << 19)],
];

describe('Java driver: the protocol', () => {
	it('says ready once it started', async () => {
		const driver = await startReady();
		expect(driver.messages).toEqual([{ type: 'ready' }]);
	});

	it.each(ids)('gives back an id with %s', async (_name, id) => {
		const driver = await startReady();
		const message = await runRaw(driver, JSON.stringify({ type: 'run', id, code: '1' }), id);
		expect(message).toMatchObject({ type: 'done', id, ok: true });
		expect(driver.rejected).toEqual([]);
	});

	it('reads every JSON escape', async () => {
		const driver = await startReady();
		const line =
			'{"type":"run","id":"\\u00e9\\ud83d\\ude00\\/\\b\\f\\n\\r\\t\\"\\\\\\u0041","code":"1"}';
		const message = await runRaw(driver, line, '\u00e9\u{1f600}/\b\f\n\r\t"\\A');
		expect(message).toMatchObject({ type: 'done', ok: true });
	});

	it('reads whitespace, any key order, other fields and numbers', async () => {
		const driver = await startReady();
		const line =
			' { "code" : "1" , "extra" : { "a" : [ 1 , -2.5e3 , { "b" : null } , true , false ] , "c" : "\\u0000" } , "id" : "spaced" , "type" : "run" } \r';
		const message = await runRaw(driver, line, 'spaced');
		expect(message).toMatchObject({ type: 'done', id: 'spaced', ok: true });
	});

	it.each([
		['text that is not JSON', 'hello there'],
		['an empty line', ''],
		['an array', '[1, 2]'],
		['a string', '"run"'],
		['an object without a type', '{"id":"x","code":"1"}'],
		['a type that is not text', '{"type":5}'],
		['an unknown type', '{"type":"dance"}'],
		['a cut-off object', '{"type":"run","id":"x"'],
		['an unknown escape', '{"type":"run","id":"\\x","code":"1"}'],
		['a bad unicode escape', '{"type":"run","id":"\\u12g4","code":"1"}'],
		['a number that is not valid', '{"type":"run","id":"x","code":"1","n":1.}'],
		['text after the object', '{"type":"run","id":"x","code":"1"} {}'],
		['a run without an id', '{"type":"run","code":"1"}'],
		['a run with a number as id', '{"type":"run","id":5,"code":"1"}'],
		['a run without code', '{"type":"run","id":"x"}'],
		['a run with a number as code', '{"type":"run","id":"x","code":5}'],
		['a very deep nesting', `{"type":"run","a":${'['.repeat(100000)}`],
	])('ignores %s and keeps working', async (_name, line) => {
		const driver = await startReady();
		driver.sendRaw(`${line}\n`);
		const message = await runRaw(driver, '{"type":"run","id":"after","code":"1"}', 'after');
		expect(message).toMatchObject({ type: 'done', id: 'after', ok: true });
		expect(doneOf(driver.messages)).toHaveLength(1);
		expect(driver.rejected).toEqual([]);
	});

	it('ignores messages it does not know and input outside a run', async () => {
		const driver = await startReady();
		driver.send({ type: 'input', text: 'early' });
		driver.send({ type: 'end-input' });
		driver.send({ type: 'interrupt' });
		const messages = await driver.run('1');
		expect(doneOf(messages)).toEqual([expect.objectContaining({ ok: true, n: 1 })]);
		expect(driver.rejected).toEqual([]);
	});

	it('numbers the runs and times them', async () => {
		const driver = await startReady();
		await driver.run('1');
		const messages = await driver.run('1');
		const [done] = doneOf(messages);
		expect(done).toMatchObject({ ok: true, n: 2 });
		expect(done?.ms).toBeGreaterThanOrEqual(0);
	});

	it('exits when Tinker closes the pipe', async () => {
		const driver = await startReady();
		driver.closeInput();
		expect(await driver.exited).toBe(0);
	});

	// The driver must run on Java 11, so it may use nothing newer. Only the compiler can check that here.
	it('compiles for Java 11, the oldest version that starts a source file', () => {
		const folder = mkdtempSync(join(tmpdir(), 'tinker-javac-'));
		try {
			const result = spawnSync(
				'javac',
				['--release', '11', '-Xlint:all', '-d', folder, javaDriverPath],
				{ encoding: 'utf8', windowsHide: true },
			);
			expect(result.stderr.replace(/Picked up .*\n/g, '')).toBe('');
			expect(result.status).toBe(0);
		} finally {
			rmSync(folder, { recursive: true, force: true });
		}
	});
});
