import { describe, expect, it } from 'vitest';
import { defaultLanguages } from '../../../src/features/language-map';
import { parseSettings } from '../../../src/features/settings';

const defaults = {
	languages: defaultLanguages('linux'),
	noticeAccepted: false,
	maxOutputLines: 5000,
	terminalLines: 16,
	waitingMilliseconds: 400,
	showLineNumbers: true,
	wrapLines: true,
	shareJavaDefinitions: true,
	shiftEnterRuns: true,
};

describe('parseSettings', () => {
	it.each([
		['nothing saved', null],
		['a string', 'x'],
		['an array', []],
		['an empty object', {}],
	])('gives the defaults for %s', (_name, data) => {
		expect(parseSettings(data, 'linux')).toEqual(defaults);
	});

	it('keeps saved values', () => {
		const saved = {
			noticeAccepted: true,
			maxOutputLines: 100,
			terminalLines: 8,
			waitingMilliseconds: 250,
			showLineNumbers: false,
			wrapLines: false,
			shareJavaDefinitions: false,
			shiftEnterRuns: false,
			languages: [{ key: 'node', command: 'node {file}', extension: 'js' }],
		};
		expect(parseSettings(saved, 'linux')).toEqual(saved);
	});

	it('keeps the optional server command and environment of a language', () => {
		const language = {
			key: 'x',
			command: 'x {file}',
			extension: 'x',
			serverCommand: 's',
			env: { A: 'b' },
		};
		expect(parseSettings({ languages: [language] }, 'linux').languages).toEqual([language]);
	});

	it('drops languages that are not valid entries', () => {
		const settings = parseSettings(
			{
				languages: [
					{ key: 'ok', command: 'ok {file}', extension: 'ok' },
					{ key: 5, command: 'x', extension: 'x' },
					{ command: 'x', extension: 'x' },
					'text',
					{ key: 'env', command: 'x', extension: 'x', env: { A: 1 } },
				],
			},
			'linux',
		);
		expect(settings.languages.map((language) => language.key)).toEqual(['ok']);
	});

	it('allows an empty language list, because the user may remove every language', () => {
		expect(parseSettings({ languages: [] }, 'linux').languages).toEqual([]);
	});

	it.each([
		['a negative line limit', { maxOutputLines: -5 }, 'maxOutputLines', 5000],
		['a text line limit', { maxOutputLines: 'many' }, 'maxOutputLines', 5000],
		['a fractional terminal height', { terminalLines: 2.5 }, 'terminalLines', 16],
		['a zero terminal height', { terminalLines: 0 }, 'terminalLines', 16],
		['a too small wait', { waitingMilliseconds: 10 }, 'waitingMilliseconds', 400],
		['a notice flag that is not a boolean', { noticeAccepted: 'yes' }, 'noticeAccepted', false],
	])('falls back for %s', (_name, saved, key, expected) => {
		expect(parseSettings(saved, 'linux')).toMatchObject({ [key]: expected });
	});

	it('ships Java, Python and Go by default', () => {
		expect(parseSettings({}, 'linux').languages.map((entry) => entry.key)).toEqual([
			'java',
			'python',
			'go',
		]);
	});

	it('drops languages without a name and repeated names, keeping the first', () => {
		const language = (key: string, command: string) => ({ key, command, extension: 'x' });
		const settings = parseSettings(
			{
				languages: [
					language('', 'a'),
					language('Go', 'b'),
					language('go', 'c'),
					language('rust', 'd'),
				],
			},
			'linux',
		);
		expect(settings.languages.map((entry) => [entry.key, entry.command])).toEqual([
			['Go', 'b'],
			['rust', 'd'],
		]);
	});

	it('shows line numbers and wraps long lines unless the user turned that off', () => {
		expect(parseSettings({}, 'linux')).toMatchObject({
			showLineNumbers: true,
			wrapLines: true,
		});
		expect(parseSettings({ showLineNumbers: false, wrapLines: false }, 'linux')).toMatchObject({
			showLineNumbers: false,
			wrapLines: false,
		});
		expect(parseSettings({ showLineNumbers: 'no', wrapLines: 0 }, 'linux')).toMatchObject({
			showLineNumbers: true,
			wrapLines: true,
		});
	});

	it('shares definitions between Java blocks unless the user turned that off', () => {
		expect(parseSettings({}, 'linux').shareJavaDefinitions).toBe(true);
		expect(parseSettings({ shareJavaDefinitions: false }, 'linux').shareJavaDefinitions).toBe(
			false,
		);
		expect(parseSettings({ shareJavaDefinitions: 'no' }, 'linux').shareJavaDefinitions).toBe(
			true,
		);
	});

	it('lets Shift+Enter run a block unless the user turned that off', () => {
		expect(parseSettings({}, 'linux').shiftEnterRuns).toBe(true);
		expect(parseSettings({ shiftEnterRuns: false }, 'linux').shiftEnterRuns).toBe(false);
		expect(parseSettings({ shiftEnterRuns: 'no' }, 'linux').shiftEnterRuns).toBe(true);
	});
});
