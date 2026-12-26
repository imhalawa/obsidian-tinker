import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { javaHelperSources } from 'tinker-java-helper';
import { javaHelperModuleSource } from '../../../scripts/java-helper-module.mjs';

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

	it('serves the real helper to the tests', () => {
		expect(javaHelperSources['TinkerJava.java']).toContain('public class TinkerJava');
	});
});
