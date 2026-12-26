import type { JavaCheckResult } from './check-java';

// Unverified guess: check the package id before trusting it.
const windowsInstallHint = 'winget install EclipseAdoptium.Temurin.25.JDK';

/** The text to show the user for a Java check that did not pass, or null when Java is fine. */
export function describeJavaStatus(
	result: JavaCheckResult,
	platform: NodeJS.Platform,
): string | null {
	let text: string;
	switch (result.status) {
		case 'ok':
			return null;
		case 'missing':
			text = 'Java was not found. Install a JDK, version 25 or newer, then restart Obsidian.';
			break;
		case 'tooOld':
			text = `Tinker needs Java 25 or newer. This computer has Java ${result.major}.`;
			break;
		case 'noCompiler':
			text =
				'This Java can run programs but has no compiler. Install a full JDK, version 25 or newer.';
			break;
	}
	return platform === 'win32' ? `${text}\n${windowsInstallHint}` : text;
}
