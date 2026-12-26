import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { join } from 'node:path';
import { createLineSplitter, encodeMessage, parseMessage } from '../../src/features/session';
import type { FromDriverMessage, ToDriverMessage } from '../../src/features/session';

export const driverPath = join(
	import.meta.dirname,
	'..',
	'..',
	'src',
	'features',
	'session',
	'drivers',
	'python-driver.py',
);

/** A real Python process running the driver, seen from Tinker's side of the pipes. */
export interface PythonDriver {
	/** Every message the driver sent, in order. */
	readonly messages: readonly FromDriverMessage[];
	/** Lines on the driver's stdout that were not valid messages. */
	readonly rejected: readonly string[];
	readonly stderr: () => string;
	readonly send: (message: ToDriverMessage) => void;
	readonly sendRaw: (text: string) => void;
	/** Sends a run message and returns what the driver sent up to its `done`. */
	readonly run: (code: string) => Promise<FromDriverMessage[]>;
	/** Waits for a message after the first `since` messages. */
	readonly waitFor: (
		predicate: (message: FromDriverMessage) => boolean,
		since?: number,
	) => Promise<FromDriverMessage>;
	readonly closeInput: () => void;
	/** Sends an operating system signal to the driver process. POSIX only: on Windows it ends the process. */
	readonly kill: (signal: NodeJS.Signals) => void;
	readonly exited: Promise<number | null>;
	readonly stop: () => Promise<void>;
}

export function pythonCommand(): string {
	return process.platform === 'win32' ? 'python' : 'python3';
}

/** Asks the installed Python whether it can import a module. Used to skip tests that need one. */
export function pythonHasModule(name: string): boolean {
	const result = spawnSync(pythonCommand(), ['-c', `import ${name}`], { windowsHide: true });
	return result.status === 0;
}

export function startPythonDriver(scriptPath: string = driverPath): PythonDriver {
	const child: ChildProcessWithoutNullStreams = spawn(pythonCommand(), [scriptPath], {
		stdio: ['pipe', 'pipe', 'pipe'],
		windowsHide: true,
	});
	const messages: FromDriverMessage[] = [];
	const rejected: string[] = [];
	let stderrText = '';
	let counter = 0;
	let closed = false;

	const splitter = createLineSplitter();
	child.stdout.setEncoding('utf8');
	child.stdout.on('data', (chunk: string) => {
		for (const event of splitter.push(chunk)) {
			if (event.kind === 'too-long') {
				rejected.push('<too long>');
				continue;
			}
			const result = parseMessage(event.line);
			if (result.ok) messages.push(result.message);
			else rejected.push(event.line);
		}
	});
	child.stderr.setEncoding('utf8');
	child.stderr.on('data', (chunk: string) => {
		stderrText += chunk;
	});
	child.stdin.on('error', () => undefined);
	const exited = new Promise<number | null>((resolve) => {
		child.once('close', (code) => {
			closed = true;
			resolve(code);
		});
	});

	async function waitFor(
		predicate: (message: FromDriverMessage) => boolean,
		since = 0,
	): Promise<FromDriverMessage> {
		const deadline = Date.now() + 15000;
		for (;;) {
			const found = messages.slice(since).find(predicate);
			if (found) return found;
			if (closed) throw new Error(`the driver exited: ${stderrText}`);
			if (Date.now() > deadline) throw new Error('timed out waiting for the driver');
			await new Promise((resolve) => setTimeout(resolve, 10));
		}
	}

	function send(message: ToDriverMessage): void {
		child.stdin.write(encodeMessage(message));
	}

	return {
		messages,
		rejected,
		stderr: () => stderrText,
		send,
		sendRaw: (text) => {
			child.stdin.write(text);
		},
		run: async (code) => {
			const since = messages.length;
			counter += 1;
			const id = `run-${counter}`;
			send({ type: 'run', id, code });
			await waitFor((message) => message.type === 'done' && message.id === id, since);
			return messages.slice(since);
		},
		waitFor,
		closeInput: () => child.stdin.end(),
		kill: (signal) => {
			child.kill(signal);
		},
		exited,
		stop: async () => {
			child.stdin.end();
			child.kill();
			await exited;
		},
	};
}
