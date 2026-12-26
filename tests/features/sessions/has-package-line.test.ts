import { describe, expect, it } from 'vitest';
import { hasPackageLine } from '../../../src/features/sessions';

describe('hasPackageLine', () => {
	it.each([
		['a package line', 'package demo;\nclass A {}'],
		['a package line with a dotted name', 'package com.example.demo;'],
		['a package line after blank lines', '\n\n  package demo;'],
		['a package line after a line comment', '// hello\npackage demo;'],
		['a package line after a block comment', '/* one\ntwo */\npackage demo;'],
		['a package line with a tab', 'package\tdemo;'],
		['Windows line breaks', '\r\npackage demo;\r\n'],
	])('finds %s', (_name, code) => {
		expect(hasPackageLine(code)).toBe(true);
	});

	it.each([
		['an empty block', ''],
		['plain code', 'int x = 1;'],
		['a word that starts with package', 'packages = 3;'],
		['a variable named package_name', 'int package_name = 1;'],
		['a package line that is not first', 'int x = 1;\npackage demo;'],
		['a package word inside a comment', '// package demo;\nint x = 1;'],
		['a package word inside a block comment', '/* package demo; */\nint x = 1;'],
		['an unclosed block comment', '/* package demo;'],
	])('does not find %s', (_name, code) => {
		expect(hasPackageLine(code)).toBe(false);
	});
});
