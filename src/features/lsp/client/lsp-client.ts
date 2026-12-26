import { clearTimeout, setTimeout } from 'node:timers';
import type { Transport } from './transport';

export interface ConfigurationItem {
	section?: string;
	scopeUri?: string;
}

export interface LspClientOptions {
	requestTimeoutMs?: number;
	/** Longer limit for initialize and shutdown, which can be slow. */
	initializeTimeoutMs?: number;
	/** Answers one workspace/configuration item. Items without an answer get null. */
	configuration?: (item: ConfigurationItem) => unknown;
}

/** A JSON-RPC error answer from the server. Keeps the server's code and data. */
export class LspError extends Error {
	readonly code: number | undefined;
	readonly data: unknown;

	constructor(message: string, code?: number, data?: unknown) {
		super(message);
		this.name = 'LspError';
		this.code = code;
		this.data = data;
	}
}

export interface LspClient {
	request(method: string, params: unknown): Promise<unknown>;
	notify(method: string, params: unknown): void;
	onNotification(method: string, handler: (params: unknown) => void): () => void;
	initialize(): Promise<unknown>;
	shutdown(): Promise<void>;
	didOpen: (uri: string, languageId: string, text: string) => void;
	didChange: (uri: string, text: string) => void;
	didClose: (uri: string) => void;
}

const defaultTimeoutMs = 10_000;
const defaultInitializeTimeoutMs = 60_000;
const internalError = -32603;
const methodNotFound = -32601;

export const clientCapabilities = {
	workspace: { configuration: true },
	textDocument: {
		synchronization: { didSave: false },
		completion: { completionItem: { snippetSupport: false } },
		publishDiagnostics: {},
		hover: { contentFormat: ['markdown', 'plaintext'] },
		signatureHelp: {
			signatureInformation: { documentationFormat: ['markdown', 'plaintext'] },
		},
	},
} satisfies Record<string, unknown>;

interface PendingRequest {
	resolve(result: unknown): void;
	reject(error: Error): void;
	timer: NodeJS.Timeout;
}

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isId(value: unknown): value is string | number {
	return typeof value === 'string' || typeof value === 'number';
}

function errorMessage(error: unknown): string {
	if (error instanceof Error) return error.message;
	return isObject(error) && typeof error.message === 'string' ? error.message : 'request failed';
}

function toLspError(error: unknown): LspError {
	if (!isObject(error)) return new LspError(errorMessage(error));
	return new LspError(
		errorMessage(error),
		typeof error.code === 'number' ? error.code : undefined,
		error.data,
	);
}

function isResponse(message: JsonObject): boolean {
	return 'result' in message !== 'error' in message;
}

function configurationItems(params: unknown): ConfigurationItem[] {
	if (!isObject(params) || !Array.isArray(params.items)) return [];
	return params.items.map((item: unknown) => {
		if (!isObject(item)) return {};
		return {
			section: typeof item.section === 'string' ? item.section : undefined,
			scopeUri: typeof item.scopeUri === 'string' ? item.scopeUri : undefined,
		};
	});
}

export function createLspClient(transport: Transport, options: LspClientOptions = {}): LspClient {
	const timeoutMs = options.requestTimeoutMs ?? defaultTimeoutMs;
	const initializeTimeoutMs = options.initializeTimeoutMs ?? defaultInitializeTimeoutMs;
	const pending = new Map<number, PendingRequest>();
	const notificationHandlers = new Map<string, Set<(params: unknown) => void>>();
	const documents = new Map<string, { version: number; languageId: string }>();
	/** Opens whose write failed. The next didChange retries each one with the latest text. */
	const pendingOpens = new Map<string, string>();
	let nextId = 1;
	let closed = false;
	let shuttingDown = false;

	const write = (message: JsonObject) =>
		transport.send(JSON.stringify({ jsonrpc: '2.0', ...message }));

	function answerFor(id: string | number, method: string, params: unknown): JsonObject {
		switch (method) {
			case 'workspace/configuration': {
				const answer = options.configuration;
				try {
					const result = configurationItems(params).map((item) =>
						answer ? (answer(item) ?? null) : null,
					);
					return { id, result };
				} catch (error) {
					return { id, error: { code: internalError, message: errorMessage(error) } };
				}
			}
			case 'client/registerCapability':
			case 'window/workDoneProgress/create':
				return { id, result: null };
			default:
				return {
					id,
					error: { code: methodNotFound, message: `Method not found: ${method}` },
				};
		}
	}

	function replyToServer(id: string | number, method: string, params: unknown) {
		try {
			write(answerFor(id, method, params));
		} catch {
			// The server can no longer be reached. Closing rejects what is waiting on it.
			transport.close();
		}
	}

	function settle(id: unknown, message: JsonObject) {
		if (typeof id !== 'number') return;
		if (!isResponse(message)) return;
		const request = pending.get(id);
		if (!request) return;
		pending.delete(id);
		clearTimeout(request.timer);
		if ('error' in message) request.reject(toLspError(message.error));
		else request.resolve(message.result);
	}

	transport.onMessage((raw) => {
		let message: unknown;
		try {
			message = JSON.parse(raw);
		} catch {
			return;
		}
		if (!isObject(message) || message.jsonrpc !== '2.0') return;
		if (typeof message.method === 'string') {
			if (isId(message.id)) replyToServer(message.id, message.method, message.params);
			else
				for (const handler of [...(notificationHandlers.get(message.method) ?? [])]) {
					try {
						handler(message.params);
					} catch {
						// One failing handler must not stop the others or the reader.
					}
				}
			return;
		}
		settle(message.id, message);
	});

	transport.onClose(() => {
		closed = true;
		for (const request of pending.values()) {
			clearTimeout(request.timer);
			request.reject(new Error('connection closed'));
		}
		pending.clear();
	});

	function requestWithin(limitMs: number, method: string, params: unknown): Promise<unknown> {
		if (closed) return Promise.reject(new Error('connection closed'));
		const id = nextId++;
		return new Promise((resolve, reject) => {
			const timer = setTimeout(() => {
				pending.delete(id);
				reject(new Error(`request ${method} timed out after ${limitMs} ms`));
			}, limitMs);
			pending.set(id, { resolve, reject, timer });
			try {
				write({ id, method, params });
			} catch (error) {
				pending.delete(id);
				clearTimeout(timer);
				reject(error instanceof Error ? error : new Error(errorMessage(error)));
			}
		});
	}

	const request = (method: string, params: unknown) =>
		shuttingDown
			? Promise.reject(new Error('client is shutting down'))
			: requestWithin(timeoutMs, method, params);

	function send(method: string, params: unknown) {
		write({ method, params });
	}

	/** Sends a notification. Returns false when it was not written: shutting down, closed or failed. */
	function trySend(method: string, params: unknown): boolean {
		if (shuttingDown || closed) return false;
		try {
			send(method, params);
			return true;
		} catch {
			// The server can no longer be reached. Document sync is best effort.
			return false;
		}
	}

	function notify(method: string, params: unknown) {
		trySend(method, params);
	}

	/** State changes only after a successful write, so a failed write is retried as the same step. */
	function closeDocument(uri: string): boolean {
		if (!documents.has(uri)) return true;
		const written = trySend('textDocument/didClose', { textDocument: { uri } });
		if (written) documents.delete(uri);
		return written;
	}

	function didClose(uri: string) {
		pendingOpens.delete(uri);
		closeDocument(uri);
	}

	function didChange(uri: string, text: string) {
		const current = documents.get(uri);
		if (!current) {
			const languageId = pendingOpens.get(uri);
			if (languageId !== undefined) openDocument(uri, languageId, text);
			return;
		}
		const version = current.version + 1;
		const written = trySend('textDocument/didChange', {
			textDocument: { uri, version },
			contentChanges: [{ text }],
		});
		if (written) current.version = version;
	}

	function didOpen(uri: string, languageId: string, text: string) {
		const current = documents.get(uri);
		if (current?.languageId === languageId) {
			didChange(uri, text);
			return;
		}
		if (current && !closeDocument(uri)) return;
		openDocument(uri, languageId, text);
	}

	/** State changes only after a successful write. A failed open stays pending for a retry. */
	function openDocument(uri: string, languageId: string, text: string) {
		const written = trySend('textDocument/didOpen', {
			textDocument: { uri, languageId, version: 1, text },
		});
		if (written) {
			pendingOpens.delete(uri);
			documents.set(uri, { version: 1, languageId });
		} else {
			pendingOpens.set(uri, languageId);
		}
	}

	return {
		request,
		notify,
		onNotification(method, handler) {
			const handlers = notificationHandlers.get(method) ?? new Set();
			handlers.add(handler);
			notificationHandlers.set(method, handlers);
			return () => {
				handlers.delete(handler);
			};
		},
		async initialize() {
			if (shuttingDown) throw new Error('client is shutting down');
			const result = await requestWithin(initializeTimeoutMs, 'initialize', {
				processId: null,
				rootUri: null,
				capabilities: clientCapabilities,
			});
			// The server needs this to start work, so a failed write fails initialize.
			if (shuttingDown || closed) throw new Error('connection closed');
			send('initialized', {});
			return result;
		},
		async shutdown() {
			shuttingDown = true;
			try {
				await requestWithin(initializeTimeoutMs, 'shutdown', undefined);
			} finally {
				// The server must always be told to exit. Closing the transport is the caller's job.
				try {
					send('exit', undefined);
				} catch {
					// The transport is already gone.
				}
			}
		},
		didOpen,
		didChange,
		didClose,
	};
}
