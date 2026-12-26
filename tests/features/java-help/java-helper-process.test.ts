import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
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

const uri = 'file:///note.java';
const pause = (milliseconds: number) => new Promise((r) => setTimeout(r, milliseconds));

/** Starts the real helper, ready for documents, and collects what it publishes. */
async function startClient() {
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
	client.onNotification('textDocument/publishDiagnostics', (params) => published.push(params));
	return { client, published };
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
		// LSP has no capability for published errors, so only sync and the requests are named.
		expect(result).toEqual({
			capabilities: {
				textDocumentSync: 1,
				completionProvider: { triggerCharacters: ['.'] },
				hoverProvider: true,
				signatureHelpProvider: { triggerCharacters: ['(', ','] },
			},
		});
		await client.shutdown();

		await until(() => recorded.exited);
		expect(recorded.exitCode).toBe(0);
		expect(recorded.pid !== undefined && isAlive(recorded.pid)).toBe(false);
		await until(() => readdirSync(tempRoot).length === 0);
	}, 90_000);

	it('publishes the errors of the current block at their places in the text', async () => {
		const { client, published } = await startClient();

		client.notify('tinker/blocks', { uri, startLines: [0, 1] });
		client.didOpen(uri, 'java', 'int a = 1;\nString s = a;');

		await until(() => published.length === 1);
		expect(published[0]).toEqual({
			uri,
			version: 1,
			diagnostics: [
				{
					range: { start: { line: 1, character: 11 }, end: { line: 1, character: 12 } },
					severity: 1,
					code: 'compiler.err.prob.found.req',
					source: 'javac',
					message: 'incompatible types: int cannot be converted to java.lang.String',
				},
			],
		});
		client.didChange(uri, 'int a = 1;\nint s = a;');
		await until(() => published.length === 2);
		expect(published[1]).toEqual({ uri, version: 2, diagnostics: [] });
		await client.shutdown();
	}, 90_000);

	it('completes at a place in the text, with the import line the name needs', async () => {
		const { client } = await startClient();
		client.notify('tinker/blocks', { uri, startLines: [0, 1] });
		client.didOpen(uri, 'java', 'int a = 1;\nclass A {\n  LocalDat\n}');

		const result = await client.request('textDocument/completion', {
			textDocument: { uri },
			position: { line: 2, character: 10 },
		});

		const top = { line: 1, character: 0 };
		expect(result).toEqual({
			isIncomplete: true,
			items: [
				{
					label: 'LocalDate',
					kind: 7,
					detail: 'java.time',
					sortText: '0000',
					additionalTextEdits: [
						{
							range: { start: top, end: top },
							newText: 'import java.time.LocalDate;\n',
						},
					],
				},
				expect.objectContaining({ label: 'LocalDateTime' }),
			],
		});
		await client.shutdown();
	}, 90_000);

	it('answers completion of a text it does not have with nothing, and keeps serving', async () => {
		const { client } = await startClient();

		const ask = (params: unknown) => client.request('textDocument/completion', params);
		const nothing = { isIncomplete: true, items: [] };

		await expect(
			ask({ textDocument: { uri }, position: { line: 0, character: 0 } }),
		).resolves.toEqual(nothing);
		await expect(ask({})).resolves.toEqual(nothing);
		await client.shutdown();
	}, 90_000);

	it('says what a name is and what is written about it, and where the name is', async () => {
		const { client } = await startClient();
		client.notify('tinker/blocks', { uri, startLines: [0, 2] });
		client.didOpen(
			uri,
			'java',
			'/** Doubles. */\nint twice(int n) { return n * 2; }\ntwice(1);',
		);
		const ask = (line: number, character: number) =>
			client.request('textDocument/hover', {
				textDocument: { uri },
				position: { line, character },
			});

		await expect(ask(2, 1)).resolves.toEqual({
			contents: { kind: 'markdown', value: '```java\nint twice(int n)\n```\n\nDoubles.' },
			range: { start: { line: 2, character: 0 }, end: { line: 2, character: 5 } },
		});
		await expect(ask(2, 7)).resolves.toBeNull();
		await expect(client.request('textDocument/hover', {})).resolves.toBeNull();
		await client.shutdown();
	}, 90_000);

	it('lists what a call can mean, with where each parameter stands', async () => {
		const { client } = await startClient();
		client.notify('tinker/blocks', { uri, startLines: [0, 2] });
		client.didOpen(
			uri,
			'java',
			'/** Adds two. */\nint add(int a, int b) { return a + b; }\nadd(1, ',
		);
		const ask = (params: unknown) => client.request('textDocument/signatureHelp', params);

		await expect(
			ask({ textDocument: { uri }, position: { line: 2, character: 7 } }),
		).resolves.toEqual({
			signatures: [
				{
					label: 'int add(int a, int b)',
					parameters: [{ label: [8, 13] }, { label: [15, 20] }],
					documentation: 'Adds two.',
				},
			],
			activeSignature: 0,
			activeParameter: 1,
		});
		await expect(
			ask({ textDocument: { uri }, position: { line: 2, character: 0 } }),
		).resolves.toBeNull();
		await expect(ask({})).resolves.toBeNull();
		await client.shutdown();
	}, 90_000);

	// javac gives up on code nested this deeply, each in its own way.
	it.each([
		['a long sum', `int b = ${'1+'.repeat(100_000)}1;`],
		['nested brackets', `int b = ${'('.repeat(100_000)}1${')'.repeat(100_000)};`],
		['nested blocks', `${'{'.repeat(100_000)}${'}'.repeat(100_000)}`],
	])(
		'clears the errors when the check of %s fails, and keeps checking',
		async (_name, text) => {
			const { client, published } = await startClient();
			client.didOpen(uri, 'java', 'int a = "x";');
			await until(() => published.length === 1);

			client.didChange(uri, text);
			await until(() => published.length === 2);
			client.didChange(uri, 'int a = "y";');
			await until(() => published.length === 3);

			expect(published[1]).toEqual({ uri, version: 2, diagnostics: [] });
			expect(published[2]).toMatchObject({
				diagnostics: [{ code: 'compiler.err.prob.found.req' }],
			});
			await client.shutdown();
		},
		90_000,
	);

	it('checks once, after typing pauses, and checks the latest text', async () => {
		const { client, published } = await startClient();
		client.didOpen(uri, 'java', 'int a = 1;');
		await until(() => published.length === 1);

		const changed = performance.now();
		client.didChange(uri, 'int a = ;');
		client.didChange(uri, 'int a = 2;');

		await until(() => published.length === 2);
		// The wait is 120 ms. A check of this text alone takes less than that.
		expect(performance.now() - changed).toBeGreaterThanOrEqual(115);
		await pause(500);
		expect(published.slice(1)).toEqual([{ uri, version: 3, diagnostics: [] }]);
		await client.shutdown();
	}, 90_000);

	it('publishes nothing for a text closed before its check, and keeps serving', async () => {
		const { client, published } = await startClient();

		client.didOpen(uri, 'java', 'int a = "x";');
		client.didClose(uri);

		await pause(500);
		await expect(client.request('tinker/unknown', {})).rejects.toThrow('Method not found');
		expect(published).toEqual([]);
		await client.shutdown();
	}, 90_000);

	it('checks code that writes, connects and starts programs without running any of it', async () => {
		const { client, published } = await startClient();
		const written = join(tempRoot, 'ran');
		let connections = 0;
		const server = createServer(() => connections++);
		await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
		const address = server.address();
		const port = typeof address === 'object' && address ? address.port : 0;
		const write = `java.nio.file.Files.writeString(java.nio.file.Path.of(${JSON.stringify(written)}), "ran")`;
		const connect = `new java.net.Socket("127.0.0.1", ${port})`;
		const both = `try { ${write}; ${connect}; } catch (Exception e) {}`;
		const earlier = [`class Early { static { ${both} } }`, `var early = ${write};`];
		const current = [
			`class Trap { static { ${both} } Trap() { ${both} } }`,
			`var field = ${write};`,
			`var socket = ${connect};`,
			`${write};`,
			`new Trap();`,
			`new ProcessBuilder("java", "-version").start();`,
			`public static void main(String[] args) throws Exception { ${write}; ${connect}; }`,
			`int wrong = "x";`,
		];

		client.notify('tinker/blocks', { uri, startLines: [0, earlier.length] });
		client.didOpen(uri, 'java', [...earlier, ...current].join('\n'));

		await until(() => published.length === 1);
		// Completion, hover and signature help read the same code, all along every line of it.
		for (const [line, text] of [...earlier, ...current].entries()) {
			const at = (character: number) => ({
				textDocument: { uri },
				position: { line, character },
			});
			await client.request('textDocument/completion', at(text.length));
			for (let character = 0; character < text.length; character += 3) {
				await client.request('textDocument/hover', at(character));
				await client.request('textDocument/signatureHelp', at(character));
			}
		}
		server.close();
		// The one mistake is found, so javac read the whole block.
		expect(published[0]).toMatchObject({
			diagnostics: [{ code: 'compiler.err.prob.found.req' }],
		});
		expect(existsSync(written)).toBe(false);
		expect(connections).toBe(0);
		// No class file is made: the helper's folder still holds its sources and nothing else.
		const folder = join(tempRoot, readdirSync(tempRoot)[0] ?? '');
		expect(readdirSync(folder, { recursive: true }).sort()).toEqual(
			Object.keys(javaHelperSources).sort(),
		);
		await client.shutdown();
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
