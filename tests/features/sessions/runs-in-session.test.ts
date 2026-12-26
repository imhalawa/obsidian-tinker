import { describe, expect, it } from 'vitest';
import { runsInSession } from '../../../src/features/sessions';

describe('runsInSession', () => {
	it.each([
		['a Java block', 'java', 'int x = 1;', true, true],
		['a Java block written in capitals', 'Java', 'int x = 1;', true, true],
		['a Java block when sharing is off', 'java', 'int x = 1;', false, false],
		['a Java block with a package line', 'java', 'package demo;\nclass A {}', true, false],
		['a Python block', 'python', 'x = 1', true, false],
		['a Go block', 'go', 'package main', true, false],
		['a block of any other language', 'rust', 'fn main() {}', true, false],
	])('decides for %s', (_name, language, code, share, expected) => {
		expect(runsInSession(language, code, share)).toBe(expected);
	});
});
