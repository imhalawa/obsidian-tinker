import { describe, expect, it } from 'vitest';
import {
	checkPython,
	describePythonStatus,
	parsePythonVersion,
	type PythonCheckOptions,
} from '../../../src/features/session';

describe('parsePythonVersion', () => {
	it.each([
		['Python 3.13.1', { major: 3, minor: 13 }],
		['Python 3.10.0\n', { major: 3, minor: 10 }],
		['\nPython 3.9.18\n\n', { major: 3, minor: 9 }],
		['Python 3.12.0rc1', { major: 3, minor: 12 }],
		['Picked up _JAVA_OPTIONS: x\nPython 3.11.4', { major: 3, minor: 11 }],
		['Python 2.7.18', { major: 2, minor: 7 }],
	])('reads %j', (text, expected) => {
		expect(parsePythonVersion(text)).toEqual(expected);
	});

	it.each([
		[''],
		['garbage'],
		['Python'],
		['Python x.y'],
		['Python 3'],
		['Python was not found; run without arguments to install from the Microsoft Store'],
	])('gives nothing for %j', (text) => {
		expect(parsePythonVersion(text)).toBeNull();
	});
});

function options(overrides: Partial<PythonCheckOptions>): PythonCheckOptions {
	return {
		command: 'python3 {file}',
		exec: () => Promise.resolve('Python 3.13.1'),
		findProgram: (program) => `/usr/bin/${program}`,
		...overrides,
	};
}

describe('checkPython', () => {
	it('is ok for Python 3.10 or newer, and asks for the version of the program in the command', async () => {
		const asked: string[][] = [];
		const result = await checkPython(
			options({
				exec: (program, args) => {
					asked.push([program, ...args]);
					return Promise.resolve('Python 3.10.0');
				},
			}),
		);
		expect(result).toEqual({ status: 'ok', path: '/usr/bin/python3', major: 3, minor: 10 });
		expect(asked).toEqual([['/usr/bin/python3', '--version']]);
	});

	it('is too old below 3.10, and says what it found', async () => {
		const result = await checkPython(options({ exec: () => Promise.resolve('Python 3.9.18') }));
		expect(result).toEqual({ status: 'tooOld', major: 3, minor: 9 });
	});

	it('is too old for Python 2', async () => {
		const result = await checkPython(options({ exec: () => Promise.resolve('Python 2.7.18') }));
		expect(result).toEqual({ status: 'tooOld', major: 2, minor: 7 });
	});

	it('is missing when the program is not on PATH, and runs nothing', async () => {
		let ran = false;
		const result = await checkPython(
			options({
				findProgram: () => null,
				exec: () => {
					ran = true;
					return Promise.resolve('');
				},
			}),
		);
		expect(result).toEqual({ status: 'missing', command: 'python3 {file}' });
		expect(ran).toBe(false);
	});

	it.each([
		['the program cannot run', () => Promise.reject(new Error('exit 9009'))],
		['it prints no version', () => Promise.resolve('hello')],
	])('is unknown when %s', async (_name, exec) => {
		const result = await checkPython(options({ exec }));
		expect(result).toEqual({
			status: 'unknown',
			command: 'python3 {file}',
			path: '/usr/bin/python3',
		});
	});

	it('is missing for a command with no program', async () => {
		expect((await checkPython(options({ command: '' }))).status).toBe('missing');
	});
});

describe('describePythonStatus', () => {
	const context = { command: 'python3 {file}' };

	it('has nothing to say when Python is fine', () => {
		expect(
			describePythonStatus({ status: 'ok', path: '/p', major: 3, minor: 12 }, context),
		).toBeNull();
	});

	it('names what was found and what is needed', () => {
		expect(describePythonStatus({ status: 'tooOld', major: 3, minor: 9 }, context)).toBe(
			'Tinker needs Python 3.10 or newer. This computer has Python 3.9. Change the Python command in Tinker settings.',
		);
	});

	it('names the command that was tried when Python is missing', () => {
		expect(
			describePythonStatus({ status: 'missing', command: 'python3 {file}' }, context),
		).toBe(
			'Python was not found. Install Python 3.10 or newer, then restart Obsidian. Tried: python3 {file}. Change the Python command in Tinker settings.',
		);
	});

	it('names the path when the version cannot be read', () => {
		expect(
			describePythonStatus(
				{ status: 'unknown', command: 'python3 {file}', path: '/usr/bin/python3' },
				context,
			),
		).toBe(
			'Tinker could not run /usr/bin/python3 to check its version. Command: python3 {file}. Change the Python command in Tinker settings.',
		);
	});
});
