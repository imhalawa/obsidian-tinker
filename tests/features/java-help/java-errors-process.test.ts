import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
	checkJava,
	createJavaEngineHost,
	createJavaErrors,
	nodeExec,
} from '../../../src/features/java-help';
import { findJava25 } from '../../support/find-java';

let tempRoot = '';
beforeEach(() => {
	tempRoot = mkdtempSync(join(tmpdir(), 'tinker-java-errors-'));
});
afterEach(() => {
	rmSync(tempRoot, { recursive: true, force: true });
});

const until = async (condition: () => boolean, milliseconds = 60_000) => {
	const end = Date.now() + milliseconds;
	while (!condition() && Date.now() < end) await new Promise((r) => setTimeout(r, 25));
	expect(condition()).toBe(true);
};

describe('Java errors with the real helper', () => {
	it('finds the error of the last block, sees it fixed and stops the helper', async () => {
		const java = await findJava25();
		const errors = createJavaErrors({
			command: () => `"${java}" {file}`,
			check: (command) =>
				checkJava({
					command,
					exec: nodeExec,
					minimum: 25,
					findProgram: () => java,
					platform: process.platform,
				}),
			createHost: (path) => createJavaEngineHost({ java: path, tempRoot }),
		});
		const published: string[][] = [];
		const document = errors.open((diagnostics) =>
			published.push(diagnostics.map((one) => one.message)),
		);

		document.check({ text: 'int a = 1;\nString s = missing;', startLines: [0, 1] });
		await until(() => published.length === 1);
		document.check({ text: 'String missing = "";\nString s = missing;', startLines: [0, 1] });
		await until(() => published.length === 2);
		errors.dispose();

		expect(published[0]?.[0]).toContain('cannot find symbol');
		expect(published[1]).toEqual([]);
		await until(() => readdirSync(tempRoot).length === 0);
	}, 120_000);
});
