import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { findDisableComments } from '../lint/disable-comments.ts';

const roots = ['src', 'tests', 'lint', 'scripts', 'e2e'];
const sourceEndings = ['.ts', '.mts', '.cts', '.mjs', '.css'];
const ignored = new Set(['node_modules', '.e2e-cache']);

function* sourceFiles(directory: string): Generator<string> {
	for (const name of readdirSync(directory)) {
		if (ignored.has(name)) continue;
		const path = join(directory, name);
		if (statSync(path).isDirectory()) yield* sourceFiles(path);
		else if (sourceEndings.some((ending) => name.endsWith(ending))) yield path;
	}
}

const rootFiles = readdirSync('.').filter(
	(name) => statSync(name).isFile() && sourceEndings.some((ending) => name.endsWith(ending)),
);

let found = 0;
for (const root of roots) {
	try {
		statSync(root);
	} catch {
		continue;
	}
	for (const file of [...sourceFiles(root)]) {
		// The tests of the checker itself must contain the directives as text.
		if (file === join('tests', 'lint', 'disable-comments.test.ts')) continue;
		for (const comment of findDisableComments(readFileSync(file, 'utf8'))) {
			console.error(`${file}:${comment.line}: ${comment.text}`);
			found++;
		}
	}
}
for (const file of rootFiles) {
	for (const comment of findDisableComments(readFileSync(file, 'utf8'))) {
		console.error(`${file}:${comment.line}: ${comment.text}`);
		found++;
	}
}
if (found > 0) {
	console.error(`${found} lint or type-check disable comment(s) found. Fix the code instead.`);
	process.exit(1);
}
