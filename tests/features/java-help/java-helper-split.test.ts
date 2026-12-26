import { execFile } from 'node:child_process';
import { copyFile, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { javaHelperSources } from 'tinker-java-helper';
import { findJava25 } from '../../support/find-java';

const run = promisify(execFile);

/** Runs one Java test file beside the real helper sources, the same way the plugin starts them. */
async function javaTests(suite: string) {
	const folder = await mkdtemp(join(tmpdir(), 'tinker-java-test-'));
	try {
		for (const [name, text] of Object.entries(javaHelperSources)) {
			await writeFile(join(folder, name), text);
		}
		const tests = join(import.meta.dirname, 'java');
		for (const name of await readdir(tests)) {
			await copyFile(join(tests, name), join(folder, name));
		}
		const { stdout } = await run(await findJava25(), [join(folder, `${suite}.java`)], {
			cwd: folder,
			timeout: 90_000,
		});
		return stdout
			.split('\n')
			.filter((line) => line !== '')
			.map((line) => {
				const [status, name, failure] = line.trimEnd().split('\t');
				return { name, failure: status === 'ok' ? '' : (failure ?? line) };
			});
	} finally {
		await rm(folder, { recursive: true, force: true });
	}
}

const suites = await Promise.all(
	[
		'SplitterTests',
		'JoinerTests',
		'VarTests',
		'DocumentsTests',
		'DiagnosticsTests',
		'PendingTests',
		'CompletionTests',
		'HoverTests',
		'SignatureTests',
	].map(async (suite) => ({
		suite,
		results: await javaTests(suite),
	})),
);

describe.each(suites)('$suite', ({ results }) => {
	it('reports its tests', () => {
		expect(results.length).toBeGreaterThan(0);
	});

	it.each(results)('$name', ({ failure }) => {
		expect(failure).toBe('');
	});
});
