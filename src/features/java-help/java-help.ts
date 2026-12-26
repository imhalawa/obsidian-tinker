import { clearTimeout, setTimeout } from 'node:timers';
import {
	createLspClient,
	EngineUnavailableError,
	parseCompletions,
	parseHover,
	parsePublishedDiagnostics,
	parseSignatureHelp,
	type Completion,
	type Diagnostic,
	type EngineHost,
	type Hover,
	type LspClient,
	type Position,
	type SignatureHelp,
	type Transport,
} from '../lsp';
import type { JavaCheckResult } from './check-java';
import { describeJavaStatus } from './describe-java-status';

export const minimumJava = 25;
/** The popup does not wait for a helper that is starting, and only briefly for its answer. */
const defaultStartWaitMs = 100;
const defaultAnswerWaitMs = 1000;
/**
 * Nothing stands in for hover and signature help, so they wait longer, both for a starting helper
 * and for its answer. The first Javadoc of a class takes a moment.
 */
const defaultHelpWaitMs = 5000;
const stoppedText =
	'Java help stopped. Tinker tries again when you edit a Java block after a minute.';
const notStartedText = 'Java help could not start. Tinker tries again when you edit a Java block.';

/** The Java blocks of a note as one text, and the line where each starts. The last is checked. */
export interface JavaText {
	text: string;
	startLines: number[];
}

/** A place in the joined text. */
export interface JavaPositionRequest extends JavaText {
	position: Position;
}

export interface JavaCompletions {
	/** The version of the Java that answered. */
	major: number;
	items: Completion[];
}

/** The Java blocks of one editor. */
export interface JavaDocument<Request extends JavaText> {
	/** Asks for the errors of this text. Only the latest one asked for is sent. */
	check(request: Request): void;
	close(): void;
}

export interface JavaHelp {
	/** `onErrors` gets what is wrong in the latest text sent, together with that request. */
	open<Request extends JavaText>(
		onErrors: (diagnostics: Diagnostic[], request: Request) => void,
	): JavaDocument<Request>;
	/** What can be written there, or null while the helper cannot say soon enough. Starts it. */
	complete(request: JavaPositionRequest): Promise<JavaCompletions | null>;
	/**
	 * What the name at this place is, or null. Without `start` it answers only when an edit or an
	 * earlier request has started the helper, so resting the pointer on a note starts nothing.
	 */
	hover(request: JavaPositionRequest, options: { start: boolean }): Promise<Hover | null>;
	/** What the call around this place can mean, or null. Starts the helper. */
	signatureHelp(request: JavaPositionRequest): Promise<SignatureHelp | null>;
	/** Why there is no Java help for the configured command, or null. */
	status(): string | null;
	dispose(): void;
}

export interface JavaHelpOptions {
	/** The Java run command from the settings, or undefined without one. */
	command: () => string | undefined;
	check: (command: string) => Promise<JavaCheckResult>;
	createHost: (java: string) => EngineHost;
	startWaitMs?: number;
	/** How long hover and signature help wait for the helper to start, and then to answer. */
	helpWaitMs?: number;
	answerWaitMs?: number;
}

interface Connection {
	transport: Transport;
	ready: Promise<LspClient>;
}

interface Connected {
	client: LspClient;
	major: number;
}

/** What the work gives, or null when it fails or takes longer. */
function within<Result>(milliseconds: number, work: Promise<Result>): Promise<Result | null> {
	return new Promise((resolve) => {
		const timer = setTimeout(() => resolve(null), milliseconds);
		work.then(
			(result) => {
				clearTimeout(timer);
				resolve(result);
			},
			() => {
				clearTimeout(timer);
				resolve(null);
			},
		);
	});
}

interface OpenDocument {
	/** Hands the errors on, when they are for what this client was sent last. */
	receive(client: LspClient, version: number | undefined, diagnostics: Diagnostic[]): void;
}

/**
 * The one connection to the Java helper. It keeps the helper told about the blocks being edited,
 * and hands back what it finds. Java is checked and started by a check or a request only, so
 * opening a note starts nothing.
 */
export function createJavaHelp(options: JavaHelpOptions): JavaHelp {
	const documents = new Map<string, OpenDocument>();
	let disposed = false;
	let opened = 0;
	let asked = 0;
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
		const client = createLspClient({
			...transport,
			// A transport has one close handler, so the connection is forgotten here too.
			onClose: (handler) =>
				transport.onClose(() => {
					if (connection?.transport === transport) connection = undefined;
					handler();
				}),
		});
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
	async function clientFor(command: string): Promise<Connected | null> {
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
			return { client, major: java.major };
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
				const connected = command === undefined ? null : await clientFor(command);
				// Read after the wait: a newer text may have arrived, or the editor may be gone.
				const request = waiting;
				waiting = undefined;
				if (connected && request && !disposed) deliver(connected.client, request);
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

	/** Asks about one place in a text, or null when the helper cannot say soon enough. */
	async function ask(
		method: string,
		{ text, startLines, position }: JavaPositionRequest,
		wait: { start: number; answer: number },
	): Promise<{ major: number; result: unknown } | null> {
		const command = options.command();
		if (command === undefined || disposed) return null;
		const connected = await within(wait.start, clientFor(command));
		if (!connected || disposed) return null;
		const { client, major } = connected;
		// A text of its own, so the errors of an editor are not disturbed.
		const uri = `file:///tinker-request-${++asked}.java`;
		client.notify('tinker/blocks', { uri, startLines });
		client.didOpen(uri, 'java', text);
		const answer = client.request(method, { textDocument: { uri }, position });
		// The helper reads in order, so it has the text until it has answered. Closed before its
		// errors are due, so none are worked out.
		client.didClose(uri);
		const result = await within(wait.answer, answer);
		return result === null || disposed ? null : { major, result };
	}

	const completionWait = {
		start: options.startWaitMs ?? defaultStartWaitMs,
		answer: options.answerWaitMs ?? defaultAnswerWaitMs,
	};
	const helpWait = {
		start: options.helpWaitMs ?? defaultHelpWaitMs,
		answer: options.helpWaitMs ?? defaultHelpWaitMs,
	};

	return {
		open,
		async complete(request) {
			const answer = await ask('textDocument/completion', request, completionWait);
			return answer && { major: answer.major, items: parseCompletions(answer.result) };
		},
		async hover(request, { start }) {
			if (!start && !connection) return null;
			const answer = await ask('textDocument/hover', request, helpWait);
			return answer && parseHover(answer.result);
		},
		async signatureHelp(request) {
			const answer = await ask('textDocument/signatureHelp', request, helpWait);
			return answer && parseSignatureHelp(answer.result);
		},
		status: () => (problem && problem.command === options.command() ? problem.text : null),
		dispose() {
			disposed = true;
			documents.clear();
			engine?.host.dispose();
		},
	};
}
