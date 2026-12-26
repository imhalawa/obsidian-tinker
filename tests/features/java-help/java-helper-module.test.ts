import esbuild from 'esbuild';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { javaHelperSources } from 'tinker-java-helper';
import {
	javaHelperEsbuildPlugin,
	javaHelperModuleSource,
} from '../../../scripts/java-helper-module.mjs';

let folder = '';
beforeEach(() => {
	folder = mkdtempSync(join(tmpdir(), 'tinker-helper-module-test-'));
});
afterEach(() => {
	rmSync(folder, { recursive: true, force: true });
});

describe('the tinker-java-helper module', () => {
	it('holds every .java file of the folder by name and nothing else', async () => {
		writeFileSync(join(folder, 'B.java'), 'class B {}\n');
		writeFileSync(join(folder, 'A.java'), 'class A {}\n');
		writeFileSync(join(folder, 'notes.txt'), 'ignored');
		const text = await javaHelperModuleSource(folder);
		expect(text).toBe(
			'export const javaHelperSources = {"A.java":"class A {}\\n","B.java":"class B {}\\n"};\n',
		);
	});

	it('rebuilds a watch build when a .java file is edited', async () => {
		// The output must be outside the watched folder, or writing it triggers a rebuild.
		const helper = join(folder, 'helper');
		mkdirSync(helper);
		writeFileSync(join(helper, 'A.java'), 'class A { int x = 1; }\n');
		const outfile = join(folder, 'out.js');
		const context = await esbuild.context({
			stdin: { contents: "export * from 'tinker-java-helper';", resolveDir: folder },
			bundle: true,
			format: 'esm',
			outfile,
			logLevel: 'silent',
			plugins: [javaHelperEsbuildPlugin(helper)],
		});
		try {
			await context.watch();
			const built = () => (existsSync(outfile) ? readFileSync(outfile, 'utf8') : '');
			await vi.waitFor(() => expect(built()).toContain('int x = 1'), 10_000);
			writeFileSync(join(helper, 'A.java'), 'class A { int x = 22222; }\n');
			await vi.waitFor(() => expect(built()).toContain('int x = 22222'), 15_000);
		} finally {
			await context.dispose();
		}
	});

	it('serves the real helper to the tests', () => {
		expect(javaHelperSources['TinkerJava.java']).toContain('public class TinkerJava');
	});
});
