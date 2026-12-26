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

export interface LspClient {
	request(method: string, params: unknown): Promise<unknown>;
	notify(method: string, params: unknown): void;
	onNotification(method: string, handler: (params: unknown) => void): () => void;
	initialize(): Promise<unknown>;
	shutdown(): Promise<void>;
	didOpen(uri: string, languageId: string, text: string): void;
	didChange(uri: string, text: string): void;
	didClose(uri: string): void;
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
	const versions = new Map<string, number>();
	let nextId = 1;
	let closed = false;

	const write = (message: JsonObject) =>
		transport.send(JSON.stringify({ jsonrpc: '2.0', ...message }));

	function replyToServer(id: string | number, method: string, params: unknown) {
		switch (method) {
			case 'workspace/configuration': {
				const answer = options.configuration;
				try {
					const result = configurationItems(params).map((item) =>
						answer ? (answer(item) ?? null) : null,
					);
					write({ id, result });
				} catch (error) {
					write({ id, error: { code: internalError, message: errorMessage(error) } });
				}
				return;
			}
			case 'client/registerCapability':
			case 'window/workDoneProgress/create':
				write({ id, result: null });
				return;
			default:
				write({
					id,
					error: { code: methodNotFound, message: `Method not found: ${method}` },
				});
		}
	}

	function settle(id: unknown, message: JsonObject) {
		if (typeof id !== 'number') return;
		const request = pending.get(id);
		if (!request) return;
		pending.delete(id);
		clearTimeout(request.timer);
		if ('error' in message) request.reject(new Error(errorMessage(message.error)));
		else request.resolve(message.result);
	}

	transport.onMessage((raw) => {
		let message: unknown;
		try {
			message = JSON.parse(raw);
		} catch {
			return;
		}
		if (!isObject(message)) return;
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

	const request = (method: string, params: unknown) => requestWithin(timeoutMs, method, params);

	function notify(method: string, params: unknown) {
		write({ method, params });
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
			const result = await requestWithin(initializeTimeoutMs, 'initialize', {
				processId: null,
				rootUri: null,
				capabilities: clientCapabilities,
			});
			notify('initialized', {});
			return result;
		},
		async shutdown() {
			try {
				await requestWithin(initializeTimeoutMs, 'shutdown', undefined);
			} finally {
				// The server must always be told to exit. Closing the transport is the caller's job.
				try {
					notify('exit', undefined);
				} catch {
					// The transport is already gone.
				}
			}
		},
		didOpen(uri, languageId, text) {
			if (versions.has(uri)) {
				this.didChange(uri, text);
				return;
			}
			versions.set(uri, 1);
			notify('textDocument/didOpen', { textDocument: { uri, languageId, version: 1, text } });
		},
		didChange(uri, text) {
			const current = versions.get(uri);
			if (current === undefined) return;
			const version = current + 1;
			versions.set(uri, version);
			notify('textDocument/didChange', {
				textDocument: { uri, version },
				contentChanges: [{ text }],
			});
		},
		didClose(uri) {
			if (!versions.delete(uri)) return;
			notify('textDocument/didClose', { textDocument: { uri } });
		},
	};
}
