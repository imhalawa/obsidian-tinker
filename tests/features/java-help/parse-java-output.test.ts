import { describe, expect, it } from 'vitest';
import { missingModules, parseJavaVersion } from '../../../src/features/java-help';

describe('parseJavaVersion', () => {
	it.each([
		['openjdk version "25" 2025-09-16', 25],
		['openjdk version "25.0.5" 2026-01-20', 25],
		['java version "1.8.0_402"', 8],
		['openjdk version "21.0.13.1" 2026-01-20', 21],
		['openjdk version "25-ea" 2025-09-16', 25],
	])('reads the major version from %s', (output, major) => {
		expect(parseJavaVersion(output)).toBe(major);
	});

	it('ignores notices before the version line', () => {
		const output =
			'Picked up JAVA_TOOL_OPTIONS: -Dfile.encoding=UTF-8\r\nopenjdk version "21.0.3" 2024-04-16\r\nOpenJDK Runtime Environment';
		expect(parseJavaVersion(output)).toBe(21);
	});

	it('ignores a notice that contains version "', () => {
		const output =
			'Picked up JAVA_TOOL_OPTIONS: -Dx=version "foo"\nopenjdk version "21.0.3" 2024-04-16';
		expect(parseJavaVersion(output)).toBe(21);
	});

	it('returns null when only a notice contains version "', () => {
		expect(parseJavaVersion('Picked up JAVA_TOOL_OPTIONS: -Dx=version "25"')).toBeNull();
	});

	it.each(['', 'command not found', 'version 25 without quotes', 'openjdk version "abc"'])(
		'returns null for %j',
		(output) => {
			expect(parseJavaVersion(output)).toBeNull();
		},
	);
});

describe('missingModules', () => {
	it('is empty when jdk.compiler and jdk.jshell are listed', () => {
		expect(missingModules('java.base@25\njdk.compiler@25\njdk.jshell@25\n')).toEqual([]);
	});

	it.each([
		['java.base@25\njava.logging@25\n', ['jdk.compiler', 'jdk.jshell']],
		['java.base@25\njdk.compiler@25\n', ['jdk.jshell']],
		['java.base@25\njdk.jshell@25\n', ['jdk.compiler']],
		['java.base@25\nxjdk.compiler.extra@25\njdk.jshell@25\n', ['jdk.compiler']],
		['', ['jdk.compiler', 'jdk.jshell']],
	])('for %j names %j', (output, expected) => {
		expect(missingModules(output)).toEqual(expected);
	});
});
