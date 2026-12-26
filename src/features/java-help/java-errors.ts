import {
	createLspClient,
	EngineUnavailableError,
	parsePublishedDiagnostics,
	type Diagnostic,
	type EngineHost,
	type LspClient,
	type Transport,
} from '../lsp';
import type { JavaCheckResult } from './check-java';
import { describeJavaStatus } from './describe-java-status';

export const minimumJava = 25;
const stoppedText =
	'Java help stopped. Tinker tries again when you edit a Java block after a minute.';
const notStartedText = 'Java help could not start. Tinker tries again when you edit a Java block.';

/** The Java blocks of a note as one text, and the line where each starts. The last is checked. */
export interface JavaText {
	text: string;
	startLines: number[];
}

/** The Java blocks of one editor. */
export interface JavaDocument<Request extends JavaText> {
	/** Asks for the errors of this text. Only the latest one asked for is sent. */
	check(request: Request): void;
	close(): void;
}

export interface JavaErrors {
	/** `onErrors` gets what is wrong in the latest text sent, together with that request. */
	open<Request extends JavaText>(
		onErrors: (diagnostics: Diagnostic[], request: Request) => void,
	): JavaDocument<Request>;
	/** Why there are no Java errors for the configured command, or null. */
	status(): string | null;
	dispose(): void;
}

export interface JavaErrorsOptions {
	/** The Java run command from the settings, or undefined without one. */
	command: () => string | undefined;
	check: (command: string) => Promise<JavaCheckResult>;
	createHost: (java: string) => EngineHost;
}

interface Connection {
	transport: Transport;
	ready: Promise<LspClient>;
}

interface OpenDocument {
	/** Hands the errors on, when they are for what this client was sent last. */
	receive(client: LspClient, version: number | undefined, diagnostics: Diagnostic[]): void;
}

/**
 * Keeps the Java helper told about the blocks being edited, and hands back what it finds. Java is
 * checked and started by the first check() only, so opening a note starts nothing.
 */
export function createJavaErrors(options: JavaErrorsOptions): JavaErrors {
	const documents = new Map<string, OpenDocument>();
	let disposed = false;
	let opened = 0;
	let checked: { command: string; result: Promise<JavaCheckResult> } | undefined;
	let problem: { command: string; text: string } | undefined;
	let engine: { java: string; host: EngineHost } | undefined;
	let connection: Connection | undefined;

	function hostFor(java: string): EngineHost {
		if (engine?.java !== java) {
			engine?.host.dispose();
			engine = { java, host: options.createHost(java) };
		}
		return engine.host;
	}

	async function start(transport: Transport): Promise<LspClient> {
		const client = createLspClient(transport);
		client.onNotification('textDocument/publishDiagnostics', (params) => {
			const published = parsePublishedDiagnostics(params);
			if (!published) return;
			documents.get(published.uri)?.receive(client, published.version, published.diagnostics);
		});
		try {
			await client.initialize();
		} catch (error) {
			transport.close();
			throw error;
		}
		return client;
	}

	async function connect(host: EngineHost): Promise<LspClient> {
		const transport = await host.use();
		if (connection?.transport !== transport) {
			const ready = start(transport);
			connection = { transport, ready };
			ready.catch(() => {
				if (connection?.ready === ready) connection = undefined;
			});
		}
		return connection.ready;
	}

	/** A client of a running helper, or null when there is none. Never rejects. */
	async function clientFor(command: string): Promise<LspClient | null> {
		if (checked?.command !== command) checked = { command, result: options.check(command) };
		const asked = checked;
		/** A failure may pass, such as a slow Java, so the next edit asks again. */
		const forget = () => {
			if (checked === asked) checked = undefined;
		};
		try {
			const java = await asked.result;
			if (disposed) return null;
			if (java.status !== 'ok') {
				if (java.status === 'unknown') forget();
				const text = describeJavaStatus(java, { command, minimum: minimumJava });
				problem = text === null ? undefined : { command, text };
				return null;
			}
			const client = await connect(hostFor(java.path));
			problem = undefined;
			return client;
		} catch (error) {
			const stopped = error instanceof EngineUnavailableError;
			// The helper keeps its own limit on restarts. Any other failure may be a stale check.
			if (!stopped) forget();
			const text = stopped ? stoppedText : notStartedText;
			if (!disposed) problem = { command, text };
			return null;
		}
	}

	function open<Request extends JavaText>(
		onErrors: (diagnostics: Diagnostic[], request: Request) => void,
	): JavaDocument<Request> {
		const uri = `file:///tinker-note-${++opened}.java`;
		let waiting: Request | undefined;
		let sent: { client: LspClient; version: number; request: Request } | undefined;
		let sending = false;

		documents.set(uri, {
			receive(client, version, diagnostics) {
				if (sent?.client === client && sent.version === version)
					onErrors(diagnostics, sent.request);
			},
		});

		function deliver(client: LspClient, request: Request): void {
			const version = sent?.client === client ? sent.version + 1 : 1;
			sent = { client, version, request };
			client.notify('tinker/blocks', { uri, startLines: request.startLines });
			// The client sends a change when the document is already open.
			client.didOpen(uri, 'java', request.text);
		}

		async function send(): Promise<void> {
			if (sending) return;
			sending = true;
			while (waiting && !disposed) {
				const command = options.command();
				const client = command === undefined ? null : await clientFor(command);
				// Read after the wait: a newer text may have arrived, or the editor may be gone.
				const request = waiting;
				waiting = undefined;
				if (client && request && !disposed) deliver(client, request);
			}
			sending = false;
		}

		return {
			check(request) {
				if (disposed || !documents.has(uri)) return;
				waiting = request;
				void send();
			},
			close() {
				waiting = undefined;
				documents.delete(uri);
				sent?.client.didClose(uri);
			},
		};
	}

	return {
		open,
		status: () => (problem && problem.command === options.command() ? problem.text : null),
		dispose() {
			disposed = true;
			documents.clear();
			engine?.host.dispose();
		},
	};
}
