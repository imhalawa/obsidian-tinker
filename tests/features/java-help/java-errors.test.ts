import { describe, expect, it } from 'vitest';
import { createJavaErrors, type JavaCheckResult } from '../../../src/features/java-help';
import { EngineUnavailableError, type EngineHost, type Transport } from '../../../src/features/lsp';

interface Message {
	id?: number;
	method: string;
	params?: unknown;
}

/** The helper's end of one connection: it records what arrives and answers initialize. */
function fakeHelper(options: { refuses?: boolean } = {}) {
	let receive: (message: string) => void = () => undefined;
	const sent: Message[] = [];
	const transport: Transport = {
		send(text) {
			const message = JSON.parse(text) as Message;
			sent.push(message);
			if (message.method === 'initialize') {
				queueMicrotask(() =>
					receive(
						JSON.stringify({
							jsonrpc: '2.0',
							id: message.id,
							...(options.refuses
								? { error: { code: 1, message: 'no' } }
								: { result: {} }),
						}),
					),
				);
			}
		},
		onMessage: (handler) => (receive = handler),
		onClose: () => undefined,
		close: () => undefined,
	};
	const publish = (uri: string, version: number, messages: string[]) => {
		const range = { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } };
		receive(
			JSON.stringify({
				jsonrpc: '2.0',
				method: 'textDocument/publishDiagnostics',
				params: {
					uri,
					version,
					diagnostics: messages.map((message) => ({ range, message })),
				},
			}),
		);
	};
	/** What was sent about documents, without the start of the connection. */
	const documentMessages = () => sent.filter((message) => !message.method.startsWith('init'));
	return { transport, sent, publish, documentMessages };
}

const ok: JavaCheckResult = { status: 'ok', path: '/jdk/bin/java', major: 25 };
const unanswered: JavaCheckResult = {
	status: 'unknown',
	command: 'java {file}',
	path: '/jdk/bin/java',
};

function setup(
	options: {
		result?: JavaCheckResult;
		unavailable?: boolean;
		refuses?: boolean;
		rejects?: boolean;
	} = {},
) {
	const settings = { command: 'java {file}' as string | undefined, result: options.result ?? ok };
	const checked: string[] = [];
	const hosts: { java: string; disposed: boolean }[] = [];
	const helpers = [fakeHelper(options)];
	let current = 0;
	const errors = createJavaErrors({
		command: () => settings.command,
		check: (command) => {
			checked.push(command);
			return options.rejects
				? Promise.reject(new Error('no answer'))
				: Promise.resolve(settings.result);
		},
		createHost(java): EngineHost {
			const host = { java, disposed: false };
			hosts.push(host);
			return {
				use: () =>
					options.unavailable
						? Promise.reject(new EngineUnavailableError())
						: Promise.resolve((helpers[current] ?? fakeHelper()).transport),
				touch: () => undefined,
				dispose: () => (host.disposed = true),
			};
		},
	});
	const published: { messages: string[]; text: string }[] = [];
	const document = errors.open<{ text: string; startLines: number[] }>((diagnostics, request) =>
		published.push({
			messages: diagnostics.map((one) => one.message),
			text: request.text,
		}),
	);
	const restart = () => {
		helpers.push(fakeHelper());
		current += 1;
	};
	const helper = () => helpers[current] ?? fakeHelper();
	return { errors, document, settings, checked, hosts, helper, published, restart };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const first = { text: 'int a = 1;', startLines: [0] };
const second = { text: 'int a = 1;\nint b = a;', startLines: [0, 1] };

function uriOf(message: Message | undefined): string {
	return (message?.params as { uri: string } | undefined)?.uri ?? '';
}

describe('createJavaErrors', () => {
	it('neither checks Java nor starts it before a block is checked', async () => {
		const { checked, hosts } = setup();
		await settle();
		expect(checked).toEqual([]);
		expect(hosts).toEqual([]);
	});

	it('sends where the blocks start and then the text', async () => {
		const { document, helper, hosts, checked } = setup();
		document.check(second);
		await settle();

		expect(checked).toEqual(['java {file}']);
		expect(hosts.map((host) => host.java)).toEqual(['/jdk/bin/java']);
		const [blocks, open] = helper().documentMessages();
		const uri = uriOf(blocks);
		expect(uri.endsWith('.java')).toBe(true);
		expect(blocks).toMatchObject({ method: 'tinker/blocks', params: { startLines: [0, 1] } });
		expect(open).toMatchObject({
			method: 'textDocument/didOpen',
			params: { textDocument: { uri, languageId: 'java', version: 1, text: second.text } },
		});
	});

	it('sends a later text as a change of the same document', async () => {
		const { document, helper, checked } = setup();
		document.check(first);
		await settle();
		document.check(second);
		await settle();

		expect(checked).toHaveLength(1);
		expect(helper().documentMessages()[3]).toMatchObject({
			method: 'textDocument/didChange',
			params: { textDocument: { version: 2 }, contentChanges: [{ text: second.text }] },
		});
	});

	it('sends only the latest text when more arrive while Java starts', async () => {
		const { document, helper } = setup();
		document.check(first);
		document.check(second);
		await settle();

		expect(helper().documentMessages()).toHaveLength(2);
		expect(helper().documentMessages()[1]).toMatchObject({
			params: { textDocument: { text: second.text } },
		});
	});

	it('gives the errors of the latest version to the document', async () => {
		const { document, helper, published } = setup();
		document.check(first);
		await settle();
		const uri = uriOf(helper().documentMessages()[0]);

		helper().publish(uri, 1, ['wrong']);

		expect(published).toEqual([{ messages: ['wrong'], text: first.text }]);
	});

	it('ignores errors of an older version', async () => {
		const { document, helper, published } = setup();
		document.check(first);
		await settle();
		document.check(second);
		await settle();

		helper().publish(uriOf(helper().documentMessages()[0]), 1, ['old']);

		expect(published).toEqual([]);
	});

	it('keeps the documents of two editors apart', async () => {
		const { errors, document, helper, published } = setup();
		const other: string[] = [];
		const otherDocument = errors.open((diagnostics) =>
			other.push(...diagnostics.map((one) => one.message)),
		);
		document.check(first);
		await settle();
		otherDocument.check(second);
		await settle();
		const uris = helper()
			.documentMessages()
			.filter((message) => message.method === 'tinker/blocks')
			.map(uriOf);

		helper().publish(uris[1] ?? '', 1, ['for the other']);

		expect(new Set(uris).size).toBe(2);
		expect(other).toEqual(['for the other']);
		expect(published).toEqual([]);
	});

	it('closes the document and drops what arrives for it later', async () => {
		const { document, helper, published } = setup();
		document.check(first);
		await settle();
		const uri = uriOf(helper().documentMessages()[0]);

		document.close();
		helper().publish(uri, 1, ['late']);

		expect(helper().documentMessages()[2]).toMatchObject({ method: 'textDocument/didClose' });
		expect(published).toEqual([]);
	});

	it('opens the document again in a restarted helper', async () => {
		const { document, helper, restart } = setup();
		document.check(first);
		await settle();
		restart();
		document.check(second);
		await settle();

		expect(helper().documentMessages()[1]).toMatchObject({
			method: 'textDocument/didOpen',
			params: { textDocument: { version: 1 } },
		});
	});

	it.each<[JavaCheckResult, string]>([
		[{ status: 'missing', command: 'java {file}' }, 'Java was not found.'],
		[{ status: 'tooOld', major: 21 }, 'This computer has Java 21.'],
	])('says why and starts nothing for %j', async (result, text) => {
		const { errors, document, hosts } = setup({ result });
		document.check(first);
		await settle();

		expect(errors.status()).toContain(text);
		expect(hosts).toEqual([]);
	});

	it('asks Java once for a command that failed', async () => {
		const { document, checked } = setup({ result: { status: 'tooOld', major: 21 } });
		document.check(first);
		await settle();
		document.check(second);
		await settle();

		expect(checked).toHaveLength(1);
	});

	it.each([
		['gave no answer', { result: unanswered }],
		['failed', { rejects: true }],
		['passed but the helper could not start', { refuses: true }],
	])('asks Java again after a check that %s', async (_case, options) => {
		const { document, checked } = setup(options);
		document.check(first);
		await settle();
		document.check(second);
		await settle();

		expect(checked).toHaveLength(2);
	});

	it('checks again after the Java command changes', async () => {
		const { errors, document, settings, hosts } = setup({
			result: { status: 'tooOld', major: 21 },
		});
		document.check(first);
		await settle();
		settings.command = '/jdk25/bin/java {file}';
		settings.result = ok;

		expect(errors.status()).toBeNull();
		document.check(first);
		await settle();

		expect(hosts).toHaveLength(1);
		expect(errors.status()).toBeNull();
	});

	it('replaces the helper when another Java is chosen', async () => {
		const { document, settings, hosts } = setup();
		document.check(first);
		await settle();
		settings.command = '/other/java {file}';
		settings.result = { ...ok, path: '/other/java' };
		document.check(second);
		await settle();

		expect(hosts).toEqual([
			{ java: '/jdk/bin/java', disposed: true },
			{ java: '/other/java', disposed: false },
		]);
	});

	it('does nothing without a Java language in the settings', async () => {
		const { document, settings, checked } = setup();
		settings.command = undefined;
		document.check(first);
		await settle();

		expect(checked).toEqual([]);
	});

	it('says that Java help stopped when the helper keeps stopping', async () => {
		const { errors, document } = setup({ unavailable: true });
		document.check(first);
		await settle();

		expect(errors.status()).toContain('Java help stopped.');
	});

	it('says that Java help could not start when the helper refuses to', async () => {
		const { errors, document, helper } = setup({ refuses: true });
		document.check(first);
		await settle();

		expect(errors.status()).toContain('Java help could not start.');
		expect(helper().documentMessages()).toEqual([]);
	});

	it('stops the helper when disposed, and checks nothing after that', async () => {
		const { errors, document, hosts, helper } = setup();
		document.check(first);
		await settle();

		errors.dispose();
		document.check(second);
		await settle();

		expect(hosts.map((host) => host.disposed)).toEqual([true]);
		expect(helper().documentMessages()).toHaveLength(2);
	});

	it('starts nothing when disposed while Java is being checked', async () => {
		const { errors, document, hosts } = setup();
		document.check(first);
		errors.dispose();
		await settle();

		expect(hosts).toEqual([]);
	});
});
