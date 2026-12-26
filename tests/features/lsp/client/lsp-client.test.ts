import { spawn, type ChildProcess } from 'node:child_process';
import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it } from 'vitest';
import {
	createLspClient,
	createStdioTransport,
	LspError,
	type LspClient,
	type LspClientOptions,
	type Transport,
} from '../../../../src/features/lsp/client';
import { fakeServerSource } from './fake-server-source';

const cleanups: (() => void)[] = [];
afterEach(() => {
	cleanups.splice(0).forEach((cleanup) => cleanup());
});

function startServer(options: LspClientOptions = {}) {
	const child: ChildProcess = spawn(process.execPath, ['-e', fakeServerSource], {
		stdio: ['pipe', 'pipe', 'inherit'],
	});
	cleanups.push(() => child.kill());
	if (!child.stdout || !child.stdin) throw new Error('no stdio');
	const transport = createStdioTransport(child.stdout, child.stdin);
	const client = createLspClient(transport, options);
	const exited = new Promise<number | null>((resolve) =>
		child.on('exit', (code) => resolve(code)),
	);
	return { client, transport, exited };
}

/** A transport the test drives by hand. */
function manualTransport() {
	const sent: unknown[] = [];
	let sendFails = false;
	let closeCalls = 0;
	let deliver: (message: string) => void = () => undefined;
	let signalClose: () => void = () => undefined;
	const transport: Transport = {
		send: (message) => {
			if (sendFails) throw new Error('write failed');
			sent.push(JSON.parse(message));
		},
		onMessage: (handler) => (deliver = handler),
		onClose: (handler) => (signalClose = handler),
		close: () => {
			closeCalls += 1;
			signalClose();
		},
	};
	return {
		transport,
		sent,
		serverSays: (message: unknown) => deliver(JSON.stringify(message)),
		sayRaw: (message: string) => deliver(message),
		serverCloses: () => signalClose(),
		breakSend: () => (sendFails = true),
		fixSend: () => (sendFails = false),
		closeCalls: () => closeCalls,
	};
}

describe('LspClient with a real server process', () => {
	it('resolves a request with the server result', async () => {
		const { client } = startServer();
		expect(await client.request('echo', { n: 1 })).toEqual({ n: 1 });
	});

	it('rejects with the server error when the request fails', async () => {
		const { client } = startServer();
		await expect(client.request('unknown/thing', null)).rejects.toThrow('no');
	});

	it('sends initialize with no root and the wanted capabilities, then initialized', async () => {
		const { client } = startServer();
		const result = await client.initialize();
		expect(result).toMatchObject({
			echoed: {
				rootUri: null,
				capabilities: {
					textDocument: {
						completion: { completionItem: { snippetSupport: false } },
						publishDiagnostics: {},
						hover: {},
						signatureHelp: {},
					},
				},
			},
		});
	});

	it('delivers publishDiagnostics to the notification handler', async () => {
		const { client } = startServer();
		const diagnostics = new Promise((resolve) =>
			client.onNotification('textDocument/publishDiagnostics', resolve),
		);
		client.didOpen('file:///a.py', 'python', 'x = 1');
		expect(await diagnostics).toEqual({
			uri: 'file:///a.py',
			diagnostics: [{ message: 'oops' }],
		});
	});

	it('answers a workspace/configuration request with one null per item', async () => {
		const { client } = startServer();
		const reply = await client.request('ask-client', {
			method: 'workspace/configuration',
			params: { items: [{ section: 'a' }, { section: 'b' }] },
		});
		expect(reply).toMatchObject({ result: [null, null] });
	});

	it('answers workspace/configuration from the configured values', async () => {
		const { client } = startServer({ configuration: (item) => ({ section: item.section }) });
		const reply = await client.request('ask-client', {
			method: 'workspace/configuration',
			params: { items: [{ section: 'a' }] },
		});
		expect(reply).toMatchObject({ result: [{ section: 'a' }] });
	});

	it.each(['client/registerCapability', 'window/workDoneProgress/create'])(
		'answers %s with null',
		async (method) => {
			const { client } = startServer();
			const reply = await client.request('ask-client', { method, params: {} });
			expect(reply).toMatchObject({ result: null });
		},
	);

	it('answers an unknown server request with error -32601', async () => {
		const { client } = startServer();
		const reply = await client.request('ask-client', { method: 'made/up', params: {} });
		expect(reply).toMatchObject({ error: { code: -32601 } });
	});

	it('sends shutdown then exit, and the server exits', async () => {
		const { client, exited } = startServer();
		await client.initialize();
		await client.shutdown();
		expect(await exited).toBe(0);
	});

	it('rejects pending requests when the server process dies', async () => {
		const { client } = startServer();
		const pending = client.request('never-answers', null);
		client.notify('die', null);
		await expect(pending).rejects.toThrow('closed');
	});
});

describe('LspClient with a manual transport', () => {
	it('rejects a request that gets no answer in time', async () => {
		const { transport } = manualTransport();
		const client = createLspClient(transport, { requestTimeoutMs: 20 });
		await expect(client.request('slow', null)).rejects.toThrow('timed out');
	});

	it('ignores a late answer after a timeout', async () => {
		const { transport, serverSays } = manualTransport();
		const client = createLspClient(transport, { requestTimeoutMs: 10 });
		await expect(client.request('slow', null)).rejects.toThrow('timed out');
		expect(() => serverSays({ jsonrpc: '2.0', id: 1, result: 1 })).not.toThrow();
	});

	it('rejects pending requests and new requests after close', async () => {
		const { transport, serverCloses } = manualTransport();
		const client = createLspClient(transport);
		const pending = client.request('a', null);
		serverCloses();
		await expect(pending).rejects.toThrow('closed');
		await expect(client.request('b', null)).rejects.toThrow('closed');
	});

	it('numbers didChange versions from 2 and sends the full text', () => {
		const { transport, sent } = manualTransport();
		const client: LspClient = createLspClient(transport);
		client.didOpen('file:///a', 'python', 'one');
		client.didChange('file:///a', 'two');
		client.didChange('file:///a', 'three');
		client.didClose('file:///a');
		expect(sent).toEqual([
			{
				jsonrpc: '2.0',
				method: 'textDocument/didOpen',
				params: {
					textDocument: {
						uri: 'file:///a',
						languageId: 'python',
						version: 1,
						text: 'one',
					},
				},
			},
			{
				jsonrpc: '2.0',
				method: 'textDocument/didChange',
				params: {
					textDocument: { uri: 'file:///a', version: 2 },
					contentChanges: [{ text: 'two' }],
				},
			},
			{
				jsonrpc: '2.0',
				method: 'textDocument/didChange',
				params: {
					textDocument: { uri: 'file:///a', version: 3 },
					contentChanges: [{ text: 'three' }],
				},
			},
			{
				jsonrpc: '2.0',
				method: 'textDocument/didClose',
				params: { textDocument: { uri: 'file:///a' } },
			},
		]);
	});

	it('keeps delivering when a notification handler throws', () => {
		const { transport, serverSays } = manualTransport();
		const client = createLspClient(transport);
		const seen: unknown[] = [];
		client.onNotification('n', () => {
			throw new Error('boom');
		});
		client.onNotification('n', (params) => seen.push(params));
		expect(() => serverSays({ jsonrpc: '2.0', method: 'n', params: 1 })).not.toThrow();
		expect(seen).toEqual([1]);
	});

	it('replies with a JSON-RPC error when the configuration callback throws', () => {
		const { transport, sent, serverSays } = manualTransport();
		createLspClient(transport, {
			configuration: () => {
				throw new Error('bad config');
			},
		});
		expect(() =>
			serverSays({
				jsonrpc: '2.0',
				id: 7,
				method: 'workspace/configuration',
				params: { items: [{ section: 'a' }] },
			}),
		).not.toThrow();
		expect(sent).toEqual([
			{ jsonrpc: '2.0', id: 7, error: { code: -32603, message: 'bad config' } },
		]);
	});

	it('sends exit even when the shutdown request times out', async () => {
		const { transport, sent } = manualTransport();
		const client = createLspClient(transport, { initializeTimeoutMs: 10 });
		await expect(client.shutdown()).rejects.toThrow('timed out');
		expect(sent).toHaveLength(2);
		expect(sent[1]).toMatchObject({ method: 'exit' });
	});

	it('sends exit even when the shutdown request is rejected by the server', async () => {
		const { transport, sent, serverSays } = manualTransport();
		const client = createLspClient(transport);
		const result = client.shutdown();
		serverSays({ jsonrpc: '2.0', id: 1, error: { code: 1, message: 'nope' } });
		await expect(result).rejects.toThrow('nope');
		expect(sent[1]).toMatchObject({ method: 'exit' });
	});

	it('omits params from shutdown and exit', async () => {
		const { transport, sent, serverSays } = manualTransport();
		const client = createLspClient(transport);
		const result = client.shutdown();
		serverSays({ jsonrpc: '2.0', id: 1, result: null });
		await result;
		expect(sent).toEqual([
			{ jsonrpc: '2.0', id: 1, method: 'shutdown' },
			{ jsonrpc: '2.0', method: 'exit' },
		]);
	});

	it('gives initialize the longer initialize timeout', async () => {
		const { transport } = manualTransport();
		const client = createLspClient(transport, {
			requestTimeoutMs: 10,
			initializeTimeoutMs: 80,
		});
		const started = Date.now();
		await expect(client.initialize()).rejects.toThrow('timed out after 80 ms');
		expect(Date.now() - started).toBeGreaterThanOrEqual(60);
	});

	it('stops calling a handler after its unsubscribe function runs', () => {
		const { transport, serverSays } = manualTransport();
		const client = createLspClient(transport);
		const seen: unknown[] = [];
		const unsubscribe = client.onNotification('n', (params) => seen.push(params));
		serverSays({ jsonrpc: '2.0', method: 'n', params: 1 });
		unsubscribe();
		serverSays({ jsonrpc: '2.0', method: 'n', params: 2 });
		expect(seen).toEqual([1]);
	});

	it('treats didOpen on an open document as a change with the next version', () => {
		const { transport, sent } = manualTransport();
		const client = createLspClient(transport);
		client.didOpen('file:///a', 'python', 'one');
		client.didOpen('file:///a', 'python', 'two');
		expect(sent[1]).toEqual({
			jsonrpc: '2.0',
			method: 'textDocument/didChange',
			params: {
				textDocument: { uri: 'file:///a', version: 2 },
				contentChanges: [{ text: 'two' }],
			},
		});
	});

	it('ignores didChange and didClose for a document that is not open', () => {
		const { transport, sent } = manualTransport();
		const client = createLspClient(transport);
		client.didChange('file:///a', 'x');
		client.didClose('file:///a');
		expect(sent).toEqual([]);
	});

	it('sends didOpen again when the first didOpen write failed', () => {
		const { transport, sent, breakSend, fixSend } = manualTransport();
		const client = createLspClient(transport);
		breakSend();
		client.didOpen('file:///a', 'python', 'one');
		fixSend();
		client.didOpen('file:///a', 'python', 'two');
		expect(sent).toMatchObject([
			{
				method: 'textDocument/didOpen',
				params: { textDocument: { version: 1, text: 'two' } },
			},
		]);
	});

	it('retries a failed didOpen with the latest text on the next didChange', () => {
		const { transport, sent, breakSend, fixSend } = manualTransport();
		const client = createLspClient(transport);
		breakSend();
		client.didOpen('file:///a', 'python', 'one');
		fixSend();
		client.didChange('file:///a', 'two');
		client.didChange('file:///a', 'three');
		expect(sent).toMatchObject([
			{
				method: 'textDocument/didOpen',
				params: { textDocument: { languageId: 'python', version: 1, text: 'two' } },
			},
			{
				method: 'textDocument/didChange',
				params: { textDocument: { version: 2 }, contentChanges: [{ text: 'three' }] },
			},
		]);
	});

	it('keeps the pending open while the retry also fails', () => {
		const { transport, sent, breakSend, fixSend } = manualTransport();
		const client = createLspClient(transport);
		breakSend();
		client.didOpen('file:///a', 'python', 'one');
		client.didChange('file:///a', 'two');
		fixSend();
		client.didChange('file:///a', 'three');
		expect(sent).toMatchObject([
			{ method: 'textDocument/didOpen', params: { textDocument: { text: 'three' } } },
		]);
	});

	it('drops a pending open on didClose', () => {
		const { transport, sent, breakSend, fixSend } = manualTransport();
		const client = createLspClient(transport);
		breakSend();
		client.didOpen('file:///a', 'python', 'one');
		fixSend();
		client.didClose('file:///a');
		client.didChange('file:///a', 'two');
		expect(sent).toEqual([]);
	});

	it('keeps the old document when the close before a language change fails', () => {
		const { transport, sent, breakSend, fixSend } = manualTransport();
		const client = createLspClient(transport);
		client.didOpen('file:///a', 'python', 'one');
		breakSend();
		client.didOpen('file:///a', 'ruby', 'two');
		fixSend();
		client.didChange('file:///a', 'three');
		expect(sent).toHaveLength(2);
		expect(sent[1]).toMatchObject({
			method: 'textDocument/didChange',
			params: { textDocument: { version: 2 } },
		});
	});

	it('keeps the document open when the didClose write failed', () => {
		const { transport, sent, breakSend, fixSend } = manualTransport();
		const client = createLspClient(transport);
		client.didOpen('file:///a', 'python', 'one');
		breakSend();
		client.didClose('file:///a');
		fixSend();
		client.didOpen('file:///a', 'python', 'two');
		expect(sent[1]).toMatchObject({ method: 'textDocument/didChange' });
	});

	it('rejects initialize when the initialized notification cannot be written', async () => {
		const { transport, sent, serverSays, breakSend } = manualTransport();
		const client = createLspClient(transport);
		const initializing = client.initialize();
		const id = (sent[0] as { id: number }).id;
		breakSend();
		serverSays({ jsonrpc: '2.0', id, result: {} });
		await expect(initializing).rejects.toThrow('write failed');
	});

	it('reopens a document at version 1 after it was closed', () => {
		const { transport, sent } = manualTransport();
		const client = createLspClient(transport);
		client.didOpen('file:///a', 'python', 'one');
		client.didClose('file:///a');
		client.didOpen('file:///a', 'python', 'two');
		expect(sent[2]).toMatchObject({
			method: 'textDocument/didOpen',
			params: { textDocument: { version: 1 } },
		});
	});

	it('rejects the request and clears it when the transport cannot send', async () => {
		const { transport, breakSend } = manualTransport();
		const client = createLspClient(transport, { requestTimeoutMs: 20 });
		breakSend();
		await expect(client.request('a', null)).rejects.toThrow('write failed');
	});

	it.each(['not json', '42', 'null', '{"id":1}'])('ignores the malformed message %s', (raw) => {
		const { transport, sayRaw } = manualTransport();
		createLspClient(transport);
		expect(() => sayRaw(raw)).not.toThrow();
	});

	it('does not throw on didChange, notify or didClose after the transport closed', () => {
		const { transport, sent, serverCloses } = manualTransport();
		const client = createLspClient(transport);
		client.didOpen('file:///a', 'python', 'one');
		serverCloses();
		sent.length = 0;
		expect(() => client.didChange('file:///a', 'two')).not.toThrow();
		expect(() => client.notify('x', null)).not.toThrow();
		expect(() => client.didClose('file:///a')).not.toThrow();
		expect(() => client.didOpen('file:///b', 'python', 'x')).not.toThrow();
		expect(sent).toEqual([]);
	});

	it('keeps the document version when a didChange write fails', () => {
		const { transport, sent, breakSend, fixSend } = manualTransport();
		const client = createLspClient(transport);
		client.didOpen('file:///a', 'python', 'one');
		breakSend();
		expect(() => client.didChange('file:///a', 'two')).not.toThrow();
		fixSend();
		client.didChange('file:///a', 'three');
		expect(sent.at(-1)).toMatchObject({ params: { textDocument: { version: 2 } } });
	});
});

describe('LspClient hardening', () => {
	it('closes the transport and rejects pending requests when a reply cannot be sent', async () => {
		const { transport, serverSays, breakSend, closeCalls } = manualTransport();
		const client = createLspClient(transport);
		const pending = client.request('a', null);
		breakSend();
		expect(() => serverSays({ jsonrpc: '2.0', id: 'x', method: 'made/up' })).not.toThrow();
		await expect(pending).rejects.toThrow('closed');
		expect(closeCalls()).toBe(1);
	});

	it.each([
		['no jsonrpc version', { id: 1, result: 1 }],
		['wrong jsonrpc version', { jsonrpc: '1.0', id: 1, result: 1 }],
		['neither result nor error', { jsonrpc: '2.0', id: 1 }],
		['both result and error', { jsonrpc: '2.0', id: 1, result: 1, error: { message: 'x' } }],
	])('ignores a response with %s and keeps the request pending', async (_name, bad) => {
		const { transport, serverSays } = manualTransport();
		const client = createLspClient(transport);
		const pending = client.request('a', null);
		serverSays(bad);
		serverSays({ jsonrpc: '2.0', id: 1, result: 'ok' });
		expect(await pending).toBe('ok');
	});

	it('rejects with an LspError that keeps the server code and data', async () => {
		const { transport, serverSays } = manualTransport();
		const client = createLspClient(transport);
		const pending = client.request('a', null);
		serverSays({
			jsonrpc: '2.0',
			id: 1,
			error: { code: -32001, message: 'bad', data: { k: 1 } },
		});
		const error: unknown = await pending.catch((caught: unknown) => caught);
		expect(error).toBeInstanceOf(LspError);
		expect(error).toMatchObject({ message: 'bad', code: -32001, data: { k: 1 } });
	});

	it('closes the old document and opens the new one when the language changes', () => {
		const { transport, sent } = manualTransport();
		const client = createLspClient(transport);
		client.didOpen('file:///a', 'python', 'one');
		client.didOpen('file:///a', 'ruby', 'two');
		expect(sent.slice(1)).toEqual([
			{
				jsonrpc: '2.0',
				method: 'textDocument/didClose',
				params: { textDocument: { uri: 'file:///a' } },
			},
			{
				jsonrpc: '2.0',
				method: 'textDocument/didOpen',
				params: {
					textDocument: { uri: 'file:///a', languageId: 'ruby', version: 1, text: 'two' },
				},
			},
		]);
	});

	it('rejects new requests and drops notifications once shutdown begins', async () => {
		const { transport, sent, serverSays } = manualTransport();
		const client = createLspClient(transport);
		const shutdown = client.shutdown();
		await expect(client.request('late', null)).rejects.toThrow('shut');
		client.notify('late/notify', null);
		client.didOpen('file:///a', 'python', 'x');
		serverSays({ jsonrpc: '2.0', id: 1, result: null });
		await shutdown;
		expect(sent).toEqual([
			{ jsonrpc: '2.0', id: 1, method: 'shutdown' },
			{ jsonrpc: '2.0', method: 'exit' },
		]);
	});

	it('rejects initialize while shutting down, without sending', async () => {
		const { transport, sent, serverSays } = manualTransport();
		const client = createLspClient(transport);
		const shutdown = client.shutdown();
		await expect(client.initialize()).rejects.toThrow('shut');
		serverSays({ jsonrpc: '2.0', id: 1, result: null });
		await shutdown;
		expect(sent.some((m) => (m as { method?: string }).method === 'initialize')).toBe(false);
	});

	it.each([
		['request', { id: 3, method: 'workspace/configuration', params: { items: [{}] } }],
		['notification', { method: 'note', params: 1 }],
		[
			'request with a wrong version',
			{ jsonrpc: '1.0', id: 3, method: 'client/registerCapability' },
		],
	])('ignores a %s without jsonrpc 2.0', (_name, message) => {
		const { transport, sent, serverSays } = manualTransport();
		const client = createLspClient(transport);
		const seen: unknown[] = [];
		client.onNotification('note', (params) => seen.push(params));
		serverSays(message);
		expect(sent).toEqual([]);
		expect(seen).toEqual([]);
	});

	it('works when didOpen, didChange and didClose are destructured', () => {
		const { transport, sent } = manualTransport();
		const { didOpen, didChange, didClose } = createLspClient(transport);
		didOpen('file:///a', 'python', 'one');
		didOpen('file:///a', 'python', 'again');
		didChange('file:///a', 'two');
		didClose('file:///a');
		expect(sent.map((message) => (message as { method: string }).method)).toEqual([
			'textDocument/didOpen',
			'textDocument/didChange',
			'textDocument/didChange',
			'textDocument/didClose',
		]);
	});
});

describe('LspClient over PassThrough streams', () => {
	it('works end to end with a server written inline', async () => {
		const toServer = new PassThrough();
		const toClient = new PassThrough();
		const client = createLspClient(createStdioTransport(toClient, toServer));
		const pending = client.request('x', 1);
		const header = String(toServer.read());
		expect(header).toContain('"method":"x"');
		const body = JSON.stringify({ jsonrpc: '2.0', id: 1, result: 'ok' });
		toClient.write(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
		expect(await pending).toBe('ok');
	});
});
