import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { javaHelperSources } from 'tinker-java-helper';
import { findOnPath } from '../../../src/features/language-map';
import { checkJava, nodeExec, startJavaHelper } from '../../../src/features/java-help';
import { createLspClient } from '../../../src/features/lsp/client';
import { isAlive } from '../../support/is-alive';

/** Finds a JDK 25 for the real helper. There is no skip: without one the tests fail on purpose. */
async function findJava25(): Promise<string> {
	const javaHome = process.env['JAVA_HOME'];
	// Quoted, because the check splits a command at spaces.
	const candidates = [...(javaHome ? [`"${join(javaHome, 'bin', 'java')}"`] : []), 'java'];
	const problems: string[] = [];
	for (const command of candidates) {
		const result = await checkJava({
			command,
			exec: nodeExec,
			minimum: 25,
			findProgram: (program) =>
				findOnPath(program, {
					pathVariable: process.env['PATH'] ?? '',
					platform: process.platform,
					isFile: existsSync,
				}),
			platform: process.platform,
		});
		if (result.status === 'ok') return result.path;
		problems.push(`${command}: ${result.status}`);
	}
	throw new Error(
		`These tests need a full JDK 25 or newer, from JAVA_HOME or on PATH. Found: ${problems.join('; ')}.`,
	);
}

let tempRoot = '';
const children: ChildProcess[] = [];
beforeEach(() => {
	tempRoot = mkdtempSync(join(tmpdir(), 'tinker-helper-process-'));
});
afterEach(() => {
	for (const child of children.splice(0)) child.kill('SIGKILL');
	rmSync(tempRoot, { recursive: true, force: true });
});

const until = async (condition: () => boolean, milliseconds = 15_000) => {
	const end = Date.now() + milliseconds;
	while (!condition() && Date.now() < end) await new Promise((r) => setTimeout(r, 25));
	expect(condition()).toBe(true);
};

/** Starts real processes and remembers the last one. */
function recordingSpawn() {
	const recorded: { pid?: number; exitCode?: number | null; exited: boolean } = { exited: false };
	const spawnProgram = (program: string, args: readonly string[], options: SpawnOptions) => {
		const child = spawn(program, [...args], options);
		children.push(child);
		recorded.pid = child.pid;
		child.once('exit', (code) => {
			recorded.exited = true;
			recorded.exitCode = code;
		});
		return child;
	};
	return { recorded, spawnProgram };
}

describe('the real Java helper', () => {
	it('answers initialize, shuts down on request and removes its folder', async () => {
		const java = await findJava25();
		const { recorded, spawnProgram } = recordingSpawn();
		const transport = await startJavaHelper({
			java,
			sources: javaHelperSources,
			tempRoot,
			spawn: spawnProgram,
		});
		expect(readdirSync(tempRoot)).toHaveLength(1);
		const client = createLspClient(transport, { initializeTimeoutMs: 60_000 });

		const result = await client.initialize();
		expect(result).toEqual({
			capabilities: {
				textDocumentSync: 1,
				completionProvider: {},
				hoverProvider: true,
				signatureHelpProvider: {},
			},
		});
		await client.shutdown();

		await until(() => recorded.exited);
		expect(recorded.exitCode).toBe(0);
		expect(recorded.pid !== undefined && isAlive(recorded.pid)).toBe(false);
		await until(() => readdirSync(tempRoot).length === 0);
	}, 90_000);

	it('ends when the transport closes, and the folder goes', async () => {
		const java = await findJava25();
		const { recorded, spawnProgram } = recordingSpawn();
		const transport = await startJavaHelper({
			java,
			sources: javaHelperSources,
			tempRoot,
			spawn: spawnProgram,
		});
		const client = createLspClient(transport, { initializeTimeoutMs: 60_000 });
		await client.initialize();
		let closed = false;
		transport.onClose(() => (closed = true));

		transport.close();

		expect(closed).toBe(true);
		await until(() => recorded.exited);
		expect(recorded.pid !== undefined && isAlive(recorded.pid)).toBe(false);
		await until(() => readdirSync(tempRoot).length === 0);
	}, 90_000);
});
