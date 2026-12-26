import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createStdioTransport, type Transport } from '../lsp';
import { killLeftovers, killTree } from '../runner';

export const helperMainFile = 'TinkerJava.java';
const maxDiagnosticBytes = 4096;

/** Fixed. Nothing from a note or a setting goes into it. */
const javaFlags = [
	'-XX:+UseSerialGC',
	'-XX:TieredStopAtLevel=1',
	'-Xmx128m',
	// The JVM writes its own warnings to stdout, which would break the protocol.
	'-Xlog:disable',
	'-Xlog:all=error:stderr',
];

export type SpawnProgram = (
	program: string,
	args: readonly string[],
	options: SpawnOptions,
) => ChildProcess;

export interface JavaHelperOptions {
	/** The full path of `java`, from the Java check. */
	java: string;
	/** File name to text. Must hold the main file. */
	sources: Readonly<Record<string, string>>;
	tempRoot: string;
	spawn?: SpawnProgram;
	/** Ends the process and what it started. */
	kill?: (child: ChildProcess) => Promise<boolean>;
	platform?: NodeJS.Platform;
}

/** The helper's side of the editor-help protocol, plus what it wrote to stderr. */
export interface JavaHelperTransport extends Transport {
	/** The end of what the process wrote to stderr. For a diagnostic, never for the user. */
	diagnostic(): string;
}

function isPlainJavaFileName(name: string): boolean {
	if (!name.endsWith('.java') || name === '.java') return false;
	return !name.includes('/') && !name.includes('\\') && !name.includes('..');
}

function checkSources(sources: JavaHelperOptions['sources']): void {
	for (const name of Object.keys(sources)) {
		if (!isPlainJavaFileName(name)) throw new Error(`Not a valid helper file name: "${name}"`);
	}
	if (!(helperMainFile in sources)) throw new Error(`The helper needs ${helperMainFile}`);
}

/**
 * Starts the Java helper from its source files and returns its transport. Closing the transport
 * kills the process and deletes the temp folder. The folder also goes when the process ends on
 * its own. The helper exits when its input closes.
 */
export async function startJavaHelper(options: JavaHelperOptions): Promise<JavaHelperTransport> {
	checkSources(options.sources);
	const platform = options.platform ?? process.platform;
	const root = resolve(options.tempRoot);
	await mkdir(root, { recursive: true });
	const folder = await mkdtemp(join(root, 'tinker-java-help-'));
	const removeFolder = () => {
		// Not awaited. On Windows the folder stays locked until the process is gone, so retry.
		void rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).catch(
			() => undefined,
		);
	};

	let child: ChildProcess;
	try {
		for (const [name, text] of Object.entries(options.sources)) {
			await writeFile(join(folder, name), text);
		}
		child = (options.spawn ?? spawn)(
			options.java,
			[...javaFlags, join(folder, helperMainFile)],
			{
				cwd: folder,
				stdio: ['pipe', 'pipe', 'pipe'],
				// A process group lets Stop reach everything the JVM started.
				detached: platform !== 'win32',
				windowsHide: true,
			},
		);
		// An error event without a listener is uncaught, and a process can report more than one.
		child.on('error', () => undefined);
	} catch (error) {
		await rm(folder, { recursive: true, force: true });
		throw error;
	}
	const { stdin, stdout, stderr } = child;
	if (!stdin || !stdout || !stderr) {
		// Without an id it never started, and kill() could then signal Obsidian's own group.
		if (child.pid !== undefined) child.kill();
		await rm(folder, { recursive: true, force: true });
		throw new Error('The helper process has no standard streams.');
	}

	let diagnostic: Buffer = Buffer.alloc(0);
	stderr.on('data', (chunk: Buffer) => {
		diagnostic = Buffer.concat([diagnostic, chunk]).subarray(-maxDiagnosticBytes);
	});
	stderr.on('error', () => undefined);
	stdin.on('error', () => undefined);

	const inner = createStdioTransport(stdout, stdin);
	let stopped = false;
	const stop = () => {
		if (stopped) return;
		stopped = true;
		inner.close();
		(options.kill ?? ((target) => killTree(target, platform)))(child).catch(() => false);
	};

	let closed = false;
	let closeReported = false;
	let closeHandler: (() => void) | undefined;
	const reportClose = () => {
		if (!closed || closeReported || !closeHandler) return;
		closeReported = true;
		closeHandler();
	};
	// The transport also closes itself, on a bad frame or a full queue. The process must not outlive it.
	inner.onClose(() => {
		closed = true;
		stop();
		reportClose();
	});
	child.once('exit', () => {
		stopped = true;
		inner.close();
		killLeftovers(child, platform);
		removeFolder();
	});
	child.once('error', () => {
		// A program that never started has no exit to wait for.
		if (child.pid !== undefined) return;
		stopped = true;
		inner.close();
		removeFolder();
	});

	return {
		send: (message) => inner.send(message),
		onMessage: (handler) => inner.onMessage(handler),
		onClose(handler) {
			closeHandler = handler;
			reportClose();
		},
		close: stop,
		diagnostic: () => diagnostic.toString('utf8'),
	};
}
