import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkJava, nodeExec } from '../../../src/features/java-help';
import { isAlive } from '../../support/is-alive';

// A stand-in for java: node prints a java-like banner on stderr, as java does.
const standIn = `
const modules = process.argv.includes('--list-modules');
if (modules) console.log('java.base@25\\njdk.compiler@25\\njdk.jshell@25');
else console.error('Picked up JAVA_TOOL_OPTIONS: -Xmx1g\\nopenjdk version "25.0.1" 2026-01-20');
`;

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
			platform: process.platform,
		});
		expect(result).toEqual({ status: 'ok', path: process.execPath, major: 25 });
	});
});

describe('nodeExec timeout', () => {
	it('rejects with a timeout error and kills the whole process tree', async () => {
		const dir = mkdtempSync(join(tmpdir(), 'tinker-exec-'));
		const pidFile = join(dir, 'grandchild.pid');
		const script = `
const { spawn } = require('node:child_process');
const { writeFileSync } = require('node:fs');
const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
writeFileSync(${JSON.stringify(pidFile)}, String(child.pid));
setTimeout(() => {}, 60000);
`;
		try {
			await expect(
				nodeExec(process.execPath, ['-e', script], { timeoutMilliseconds: 1500 }),
			).rejects.toThrow(/timed out/i);
			const grandchild = Number(readFileSync(pidFile, 'utf8'));
			expect(grandchild).toBeGreaterThan(0);
			const deadline = Date.now() + 5000;
			while (isAlive(grandchild) && Date.now() < deadline) {
				await new Promise((done) => setTimeout(done, 50));
			}
			expect(isAlive(grandchild)).toBe(false);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});

describe('nodeExec leftovers', () => {
	it.skipIf(process.platform === 'win32')(
		'resolves soon after the program exits and kills a grandchild that holds the pipes',
		async () => {
			const dir = mkdtempSync(join(tmpdir(), 'tinker-exec-'));
			const pidFile = join(dir, 'grandchild.pid');
			const script = `
const { spawn } = require('node:child_process');
const { writeFileSync } = require('node:fs');
const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'inherit' });
writeFileSync(${JSON.stringify(pidFile)}, String(child.pid));
child.unref();
`;
			try {
				const started = Date.now();
				await nodeExec(process.execPath, ['-e', script], { timeoutMilliseconds: 20_000 });
				expect(Date.now() - started).toBeLessThan(5000);
				const grandchild = Number(readFileSync(pidFile, 'utf8'));
				expect(grandchild).toBeGreaterThan(0);
				const deadline = Date.now() + 5000;
				while (isAlive(grandchild) && Date.now() < deadline) {
					await new Promise((done) => setTimeout(done, 50));
				}
				expect(isAlive(grandchild)).toBe(false);
			} finally {
				rmSync(dir, { recursive: true, force: true });
			}
		},
	);
});
