import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

export const javaHelperModuleName = 'tinker-java-helper';

async function javaFileNames(directory) {
	return (await readdir(directory)).filter((name) => name.endsWith('.java')).sort();
}

/** JavaScript text of the virtual module: the helper's files by name. Never copy them by hand. */
export async function javaHelperModuleSource(directory) {
	const names = await javaFileNames(directory);
	const sources = {};
	for (const name of names) sources[name] = await readFile(join(directory, name), 'utf8');
	return `export const javaHelperSources = ${JSON.stringify(sources)};\n`;
}

/** Serves the virtual module to esbuild. */
export function javaHelperEsbuildPlugin(directory) {
	return {
		name: 'tinker-java-helper',
		setup(build) {
			build.onResolve({ filter: /^tinker-java-helper$/ }, () => ({
				path: javaHelperModuleName,
				namespace: javaHelperModuleName,
				watchDirs: [directory],
			}));
			build.onLoad({ filter: /.*/, namespace: javaHelperModuleName }, async () => ({
				contents: await javaHelperModuleSource(directory),
				loader: 'js',
				// A watched folder reports added and removed files only, not edits.
				watchFiles: (await javaFileNames(directory)).map((name) => join(directory, name)),
				watchDirs: [directory],
			}));
		},
	};
}

/** Serves the virtual module to Vitest, so tests read the real helper source. */
export function javaHelperVitePlugin(directory) {
	const resolved = `\0${javaHelperModuleName}`;
	return {
		name: 'tinker-java-helper',
		resolveId: (id) => (id === javaHelperModuleName ? resolved : undefined),
		load: (id) => (id === resolved ? javaHelperModuleSource(directory) : undefined),
	};
}
