import lint from '@commitlint/lint';
import load from '@commitlint/load';
import { describe, expect, it } from 'vitest';
import config from '../../commitlint.config.mjs';

async function problemsIn(message: string): Promise<string[]> {
	const loaded = await load(config);
	const result = await lint(message, loaded.rules, { plugins: loaded.plugins });
	return result.errors.map((error) => error.name);
}

describe('commit messages', () => {
	it('accept a subject that ends with the key', async () => {
		expect(await problemsIn('feat(blocks): find fenced blocks (TNKR-6)')).toEqual([]);
	});

	it('reject a subject without a key', async () => {
		expect(await problemsIn('feat(blocks): find fenced blocks')).toContain(
			'subject-ends-with-key',
		);
	});

	it('reject a key at the start of the subject', async () => {
		expect(await problemsIn('feat(blocks): TNKR-6 find fenced blocks')).toContain(
			'subject-ends-with-key',
		);
	});

	it('reject a subject that is not a conventional commit', async () => {
		expect(await problemsIn('find fenced blocks (TNKR-6)')).not.toEqual([]);
	});
});
