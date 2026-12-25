import { describe, expect, it } from 'vitest';
import { splitCommand } from '../../../src/features/language-map';

describe('splitCommand', () => {
	it.each([
		['one word', 'java', ['java']],
		['words', 'java --enable-preview {file}', ['java', '--enable-preview', '{file}']],
		['extra spaces and tabs', '  go \t run   {file} ', ['go', 'run', '{file}']],
		['double quotes keep spaces', 'py "my script.py" -v', ['py', 'my script.py', '-v']],
		['single quotes keep spaces', "py 'my script.py'", ['py', 'my script.py']],
		['quotes joined to text', 'a"b c"d', ['ab cd']],
		['escaped quote inside double quotes', 'x "a\\"b"', ['x', 'a"b']],
		[
			'backslash outside quotes is kept',
			'C:\\Java\\bin\\java.exe {file}',
			['C:\\Java\\bin\\java.exe', '{file}'],
		],
		['empty quotes make an empty argument', 'x ""', ['x', '']],
		[
			'shell characters stay plain text',
			'x a;b && c | d $HOME `y`',
			['x', 'a;b', '&&', 'c', '|', 'd', '$HOME', '`y`'],
		],
		['empty command', '   ', []],
	])('splits %s', (_name, command, expected) => {
		expect(splitCommand(command)).toEqual(expected);
	});

	it.each([['x "abc'], ["x 'abc"]])('rejects an unclosed quote in %s', (command) => {
		expect(() => splitCommand(command)).toThrowError('Unclosed quote');
	});

	it('keeps a backslash literal in single quotes, so a Windows folder can end with one', () => {
		expect(splitCommand("'C:\\Tools\\' {file}")).toEqual(['C:\\Tools\\', '{file}']);
	});
});
