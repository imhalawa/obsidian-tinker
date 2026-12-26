import { splitLines } from '../../text';

const versionMarker = 'version "';

/**
 * Reads the major version from `java -version` output.
 * Lines before the version line (for example "Picked up JAVA_TOOL_OPTIONS") are ignored.
 * `1.8.0_402` is Java 8: before Java 9 the number started with `1.`.
 */
export function parseJavaVersion(output: string): number | null {
	const line = splitLines(output).find((candidate) => candidate.includes(versionMarker));
	if (line === undefined) return null;
	const afterMarker = line.slice(line.indexOf(versionMarker) + versionMarker.length);
	const quoted = afterMarker.slice(0, Math.max(afterMarker.indexOf('"'), 0));
	const parts = quoted.split('.');
	const first = Number.parseInt(parts[0] ?? '', 10);
	if (Number.isNaN(first)) return null;
	if (first !== 1) return first;
	const second = Number.parseInt(parts[1] ?? '', 10);
	return Number.isNaN(second) ? null : second;
}

/** True only when `java --list-modules` lists both the compiler and jshell. */
export function hasCompilerModules(listModulesOutput: string): boolean {
	const names = splitLines(listModulesOutput).map((line) => line.trim().split('@')[0]);
	return names.includes('jdk.compiler') && names.includes('jdk.jshell');
}
