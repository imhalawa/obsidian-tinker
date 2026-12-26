import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { build } from 'esbuild';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { driverLoaders } from '../../../esbuild.loaders.mjs';
import { driverText, writeDriverFile } from '../../../src/features/session';
import { driverPath } from '../../support/python-driver';
import { javaDriverPath } from '../../support/java-driver';

let tempRoot = '';
beforeAll(async () => {
	tempRoot = await mkdtemp(join(tmpdir(), 'tinker-driver-files-'));
});
afterAll(async () => {
	await rm(tempRoot, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

describe('driverText', () => {
	it('is the Python driver file, byte for byte', () => {
		expect(driverText('python')).toBe(readFileSync(driverPath, 'utf8'));
	});

	it('is the Java driver file, byte for byte', () => {
		expect(driverText('java')).toBe(readFileSync(javaDriverPath, 'utf8'));
	});
});

describe('writeDriverFile', () => {
	it.each([
		['python', 'python-driver.py'],
		['java', 'TinkerShell.java'],
	] as const)('writes the %s driver under its own name', async (language, fileName) => {
		const written = await writeDriverFile(language, tempRoot);
		expect(basename(written.path)).toBe(fileName);
		expect(readFileSync(written.path, 'utf8')).toBe(driverText(language));
		await written.remove();
	});

	it('puts each session in a new folder with a random name, inside the temp root', async () => {
		const first = await writeDriverFile('python', tempRoot);
		const second = await writeDriverFile('python', tempRoot);
		expect(dirname(first.folder)).toBe(tempRoot);
		expect(first.folder).not.toBe(second.folder);
		await Promise.all([first.remove(), second.remove()]);
	});

	it('makes the temp root when it does not exist yet', async () => {
		const root = join(tempRoot, 'not', 'there', 'yet');
		const written = await writeDriverFile('python', root);
		expect(dirname(written.folder)).toBe(root);
		expect(existsSync(written.path)).toBe(true);
		await written.remove();
	});

	it('does not reject when the folder cannot be removed, and tries the removal again first', async () => {
		const refused: { path: string; retries: number | undefined }[] = [];
		const written = await writeDriverFile('python', tempRoot, (path, options) => {
			refused.push({ path: String(path), retries: options?.maxRetries });
			return Promise.reject(new Error('EBUSY: resource busy or locked'));
		});
		await expect(written.remove()).resolves.toBeUndefined();
		expect(refused).toEqual([{ path: written.folder, retries: expect.any(Number) as number }]);
		expect(refused[0]?.retries).toBeGreaterThan(0);
		await rm(written.folder, { recursive: true, force: true });
	});

	it('removes the whole folder, and may be asked twice', async () => {
		const written = await writeDriverFile('java', tempRoot);
		await written.remove();
		await written.remove();
		expect(existsSync(written.folder)).toBe(false);
	});
});

describe('the build', () => {
	it.each([
		['python', driverPath],
		['java', javaDriverPath],
	] as const)('ships the %s driver file as it is on disk', async (language, path) => {
		const bundled = join(tempRoot, `bundle-${language}.cjs`);
		await build({
			stdin: {
				contents: "export { driverText } from './src/features/session/driver-files.ts';",
				resolveDir: join(import.meta.dirname, '..', '..', '..'),
				loader: 'ts',
			},
			bundle: true,
			outfile: bundled,
			format: 'cjs',
			platform: 'node',
			loader: driverLoaders,
			logLevel: 'silent',
		});
		const shipped: unknown = createRequire(import.meta.url)(bundled);
		expect(isTextOf(shipped) && shipped.driverText(language)).toBe(readFileSync(path, 'utf8'));
	});
});

function isTextOf(value: unknown): value is { driverText: (language: string) => string } {
	return typeof value === 'object' && value !== null && 'driverText' in value;
}
