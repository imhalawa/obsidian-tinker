import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { javaHelperSources } from 'tinker-java-helper';
import { startJavaHelper } from '../../../src/features/java-help';
import { createLspClient } from '../../../src/features/lsp/client';
import { findJava25 } from '../../support/find-java';
import { isAlive } from '../../support/is-alive';

let tempRoot = '';
const children: ChildProcess[] = [];
beforeEach(() => {
	tempRoot = mkdtempSync(join(tmpdir(), 'tinker-helper-process-'));
});
/** Kills a process and waits until it is gone. */
const end = (child: ChildProcess) =>
	new Promise<void>((done) => {
		if (child.exitCode !== null || child.signalCode !== null) return done();
		child.once('exit', () => done());
		child.kill('SIGKILL');
	});
afterEach(async () => {
	// Windows locks the folder a process works in until that process is gone.
	await Promise.all(children.splice(0).map(end));
	// The helper's own folder may be on its way out at the same time.
	rmSync(tempRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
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
		// Only full text sync is handled beyond the lifecycle, so only that is advertised.
		expect(result).toEqual({ capabilities: { textDocumentSync: 1 } });
		await client.shutdown();

		await until(() => recorded.exited);
		expect(recorded.exitCode).toBe(0);
		expect(recorded.pid !== undefined && isAlive(recorded.pid)).toBe(false);
		await until(() => readdirSync(tempRoot).length === 0);
	}, 90_000);

	it('takes blocks and documents without publishing anything, and keeps serving', async () => {
		const java = await findJava25();
		const { spawnProgram } = recordingSpawn();
		const transport = await startJavaHelper({
			java,
			sources: javaHelperSources,
			tempRoot,
			spawn: spawnProgram,
		});
		const client = createLspClient(transport, { initializeTimeoutMs: 60_000 });
		await client.initialize();
		const published: unknown[] = [];
		client.onNotification('textDocument/publishDiagnostics', (params) =>
			published.push(params),
		);
		const uri = 'file:///note.java';

		client.notify('tinker/blocks', { uri, startLines: [0, 1] });
		client.didOpen(uri, 'java', 'int a = 1;\na.');
		client.didChange(uri, 'int a = 1;\na++;');
		client.didClose(uri);

		await expect(client.request('tinker/unknown', {})).rejects.toThrow('Method not found');
		expect(published).toEqual([]);
		await client.shutdown();
		transport.close();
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
