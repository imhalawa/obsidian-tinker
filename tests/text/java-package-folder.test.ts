import { describe, expect, it } from 'vitest';
import { javaPackageFolders } from '../../src/text';

describe('javaPackageFolders', () => {
	it.each([
		['a plain name', 'package demo;\nclass A {}', ['demo']],
		['a dotted name', 'package com.example.demo;', ['com', 'example', 'demo']],
		['spaces around the dots', 'package com . example;', ['com', 'example']],
		['after comments', '// hi\n/* x */\npackage demo;', ['demo']],
		['an annotation-free line break', 'package\n  demo;', ['demo']],
		['Windows line breaks', '\r\npackage demo;\r\n', ['demo']],
	])('reads %s', (_name, code, folders) => {
		expect(javaPackageFolders(code)).toEqual(folders);
	});

	it.each([
		['no package line', 'class A {}'],
		['an empty name', 'package ;'],
		['a missing semicolon', 'package demo'],
		['a parent folder', 'package ..;'],
		['a path separator', 'package a/b;'],
		['a backslash', 'package a\\b;'],
		['an empty part', 'package a..b;'],
		['a name that starts with a digit', 'package 1a;'],
	])('gives no folders for %s', (_name, code) => {
		expect(javaPackageFolders(code)).toEqual([]);
	});
});
