import { splitLines } from '../../text';

const versionMarker = ' version "';

/** The text after `version "` when the line is `word version "...`, else null. */
function versionTextOf(line: string): string | null {
	const trimmed = line.trim();
	const markerAt = trimmed.indexOf(versionMarker);
	if (markerAt <= 0) return null;
	const firstWord = trimmed.slice(0, markerAt);
	if (firstWord.includes(' ') || firstWord.includes('\t')) return null;
	return trimmed.slice(markerAt + versionMarker.length);
}

/**
 * Reads the major version from `java -version` output.
 * Only a line that starts with one word and then ` version "` counts, so notices
 * such as "Picked up JAVA_TOOL_OPTIONS: ..." are ignored.
 * `1.8.0_402` is Java 8: before Java 9 the number started with `1.`.
 */
export function parseJavaVersion(output: string): number | null {
	const afterMarker = splitLines(output)
		.map(versionTextOf)
		.find((text) => text !== null);
	if (afterMarker === undefined || afterMarker === null) return null;
	const quoted = afterMarker.slice(0, Math.max(afterMarker.indexOf('"'), 0));
	const parts = quoted.split('.');
	const first = Number.parseInt(parts[0] ?? '', 10);
	if (Number.isNaN(first)) return null;
	if (first !== 1) return first;
	const second = Number.parseInt(parts[1] ?? '', 10);
	return Number.isNaN(second) ? null : second;
}

const requiredModules = ['jdk.compiler', 'jdk.jshell'] as const;

export type RequiredModule = (typeof requiredModules)[number];

/** The required modules that `java --list-modules` does not list. Empty when all are there. */
export function missingModules(listModulesOutput: string): RequiredModule[] {
	const names = splitLines(listModulesOutput).map((line) => line.trim().split('@')[0]);
	return requiredModules.filter((name) => !names.includes(name));
}
