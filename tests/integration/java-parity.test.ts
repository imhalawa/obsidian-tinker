import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { codeBlocks, textForBlock } from '../../src/features/editor-help/block-text';
import {
	checkConfiguredJava,
	createJavaEngineHost,
	createJavaHelp,
	type JavaHelp,
	type JavaText,
} from '../../src/features/java-help';
import { runsInSession } from '../../src/features/sessions/runs-in-session';
import { startDriverProcess } from '../support/driver-process';
import { findJava25 } from '../support/find-java';
import { javaDriverPath } from '../support/java-driver';
import { notes, type Verdict } from '../support/java-parity-corpus';

// The editor must not mark as wrong what Run accepts, nor accept what Run rejects. Each block of a
// note runs as the Run button runs it, and is checked as the editor checks it.
let tempRoot = '';
let java = '';
let help: JavaHelp;
/** The driver, compiled once, so that each note does not wait for that. */
let driverClasses = '';

beforeAll(async () => {
	tempRoot = mkdtempSync(join(tmpdir(), 'tinker-java-parity-'));
	java = await findJava25();
	driverClasses = join(tempRoot, 'driver');
	const compiled = spawnSync(
		java,
		['-m', 'jdk.compiler/com.sun.tools.javac.Main', '-d', driverClasses, javaDriverPath],
		{ encoding: 'utf8', windowsHide: true },
	);
	if (compiled.status !== 0) throw new Error(compiled.stderr);
	help = createJavaHelp({
		command: () => `"${java}" {file}`,
		check: checkConfiguredJava,
		createHost: (path) => createJavaEngineHost({ java: path, tempRoot }),
	});
}, 120_000);

afterAll(async () => {
	help.dispose();
	// The helper's folder goes a moment after it stops.
	rmSync(tempRoot, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

/** A block with a package line leaves the session and runs as a file of its own. */
function runFile(code: string): Verdict {
	const folder = mkdtempSync(join(tempRoot, 'run-'));
	const file = join(folder, 'block.java');
	writeFileSync(file, code);
	const result = spawnSync(java, [file], { encoding: 'utf8', windowsHide: true });
	rmSync(folder, { recursive: true, force: true });
	return result.status === 0 ? 'accepts' : 'rejects';
}

/** Each session is two Java processes, so only some run at once. */
const sessions = 2;
let running = 0;
const queue: (() => void)[] = [];

async function run(blocks: readonly string[]): Promise<Verdict[]> {
	if (running === sessions) await new Promise<void>((resolve) => queue.push(resolve));
	else running += 1;
	// Other tests load the machine at the same time.
	const driver = startDriverProcess(java, ['-cp', driverClasses, 'TinkerShell'], 90_000);
	try {
		await driver.waitFor((message) => message.type === 'ready');
		const verdicts: Verdict[] = [];
		for (const code of blocks) {
			if (!runsInSession('java', code, true)) {
				verdicts.push(runFile(code));
				continue;
			}
			const messages = await driver.run(code);
			const refused = messages.some(
				(message) => message.type === 'error' && message.kind === 'CompileError',
			);
			verdicts.push(refused ? 'rejects' : 'accepts');
		}
		return verdicts;
	} finally {
		await driver.stop();
		const next = queue.shift();
		if (next) next();
		else running -= 1;
	}
}

/** What the editor underlines in each block, when that block is edited. */
async function check(blocks: readonly string[]): Promise<string[][]> {
	const markdown = blocks.map((code) => `\`\`\`java\n${code}\n\`\`\``).join('\n\n');
	const found = codeBlocks(markdown, 'java');
	let answer: (messages: string[]) => void = () => undefined;
	const document = help.open<JavaText>((diagnostics) =>
		answer(diagnostics.map((diagnostic) => diagnostic.message)),
	);
	const errors: string[][] = [];
	for (let block = 0; block < blocks.length; block++) {
		errors.push(
			await new Promise<string[]>((resolve) => {
				answer = resolve;
				document.check(textForBlock(found, block));
			}),
		);
	}
	document.close();
	return errors;
}

describe.concurrent('Java editor help and Run agree', () => {
	it.each(notes)(
		'$name',
		async ({ blocks }) => {
			const code = blocks.map((block) => block.code);
			const [ran, errors] = await Promise.all([run(code), check(code)]);

			expect(
				code.map((one, at) => ({
					code: one,
					run: ran[at],
					editor: errors[at]?.length ? 'rejects' : 'accepts',
				})),
			).toEqual(
				blocks.map(({ code: one, run: expected, editorDiffers }) => ({
					code: one,
					run: expected,
					editor: editorDiffers
						? expected === 'accepts'
							? 'rejects'
							: 'accepts'
						: expected,
				})),
			);
		},
		240_000,
	);
});
