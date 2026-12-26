import { beforeEach, describe, expect, it } from 'vitest';
import { checkJava, clearJavaCheckCache, nodeExec } from '../../../src/features/java-help';

// A stand-in for java: node prints a java-like banner on stderr, as java does.
const standIn = `
const modules = process.argv.includes('--list-modules');
if (modules) console.log('java.base@25\\njdk.compiler@25\\njdk.jshell@25');
else console.error('Picked up JAVA_TOOL_OPTIONS: -Xmx1g\\nopenjdk version "25.0.1" 2026-01-20');
`;

beforeEach(() => {
	clearJavaCheckCache();
});

describe('nodeExec', () => {
	it('returns what the program printed on stdout and stderr', async () => {
		const text = await nodeExec(process.execPath, [
			'-e',
			'console.log("out"); console.error("err")',
		]);
		expect(text).toContain('out');
		expect(text).toContain('err');
	});

	it('rejects when the program does not exist', async () => {
		await expect(nodeExec('tinker-no-such-program', [])).rejects.toBeInstanceOf(Error);
	});

	it('rejects when the program exits with an error', async () => {
		await expect(nodeExec(process.execPath, ['-e', 'process.exit(3)'])).rejects.toBeInstanceOf(
			Error,
		);
	});

	it('does not use a shell', async () => {
		const text = await nodeExec(process.execPath, ['-p', '"a;b|$HOME"']);
		expect(text).toContain('a;b|$HOME');
	});

	it('lets checkJava accept a program that prints a java banner', async () => {
		const result = await checkJava({
			command: 'java {file}',
			exec: (_program, args) => nodeExec(process.execPath, ['-e', standIn, '--', ...args]),
			minimum: 25,
			findProgram: () => process.execPath,
			stat: () => Promise.resolve({ size: 1, mtimeMs: 1 }),
			platform: process.platform,
		});
		expect(result).toEqual({ status: 'ok', path: process.execPath, major: 25 });
	});
});
