import { describe, expect, it } from 'vitest';
import { parseSettings, readSettingValue, writeSettingValue } from '../../../src/features/settings';

const settings = () =>
	parseSettings(
		{
			languages: [
				{ key: 'a', command: 'a {file}', extension: 'a', serverCommand: 'srv' },
				{ key: 'b', command: 'b {file}', extension: 'b' },
			],
		},
		'linux',
	);

describe('readSettingValue', () => {
	it.each([
		['a language field', 'languages.0.command', 'a {file}'],
		['the second language', 'languages.1.key', 'b'],
		['an optional field that is set', 'languages.0.serverCommand', 'srv'],
		['an optional field that is missing', 'languages.1.serverCommand', ''],
		['a plain setting', 'maxOutputLines', 5000],
		['a switch', 'wrapLines', true],
		['the Java sharing switch', 'shareJavaDefinitions', true],
		['the Shift+Enter switch', 'shiftEnterRuns', true],
		['an unknown key', 'nothing', undefined],
		['a language that does not exist', 'languages.9.command', undefined],
		['an unknown language field', 'languages.0.env', undefined],
	])('reads %s', (_name, key, expected) => {
		expect(readSettingValue(settings(), key)).toEqual(expected);
	});
});

describe('writeSettingValue', () => {
	it('writes a language field', () => {
		const value = settings();
		writeSettingValue(value, 'languages.1.command', 'node {file}');
		expect(value.languages[1]?.command).toBe('node {file}');
	});

	it('trims the name and the extension', () => {
		const value = settings();
		writeSettingValue(value, 'languages.0.key', '  x ');
		writeSettingValue(value, 'languages.0.extension', ' y ');
		expect(value.languages[0]).toMatchObject({ key: 'x', extension: 'y' });
	});

	it('removes an optional field when it is emptied', () => {
		const value = settings();
		writeSettingValue(value, 'languages.0.serverCommand', '  ');
		expect(value.languages[0]).not.toHaveProperty('serverCommand');
	});

	it('writes a plain number setting', () => {
		const value = settings();
		writeSettingValue(value, 'terminalLines', 8);
		expect(value.terminalLines).toBe(8);
	});

	it.each([
		['a number below the minimum', 'terminalLines', 0],
		['a number that is not whole', 'terminalLines', 2.5],
		['text for a number', 'maxOutputLines', 'many'],
		['an unknown key', 'bogus', 1],
		['a language that does not exist', 'languages.7.command', 'x'],
		['text that is not text', 'languages.0.command', 5],
	])('ignores %s', (_name, key, input) => {
		const value = settings();
		const before = JSON.stringify(value);
		writeSettingValue(value, key, input);
		expect(JSON.stringify(value)).toBe(before);
	});

	it('writes a switch only with true or false', () => {
		const value = settings();
		writeSettingValue(value, 'showLineNumbers', false);
		expect(value.showLineNumbers).toBe(false);
		writeSettingValue(value, 'showLineNumbers', 'yes');
		expect(value.showLineNumbers).toBe(false);
	});

	it('writes the Java sharing switch', () => {
		const value = settings();
		writeSettingValue(value, 'shareJavaDefinitions', false);
		expect(value.shareJavaDefinitions).toBe(false);
	});

	it('writes the Shift+Enter switch', () => {
		const value = settings();
		writeSettingValue(value, 'shiftEnterRuns', false);
		expect(value.shiftEnterRuns).toBe(false);
	});
});
