import { splitCommand } from '../language-map';
import { hasCompilerModules, parseJavaVersion } from './parse-java-output';

export type JavaCheckResult =
	| { status: 'ok'; path: string; major: number; hasSources?: boolean }
	| { status: 'missing' }
	| { status: 'tooOld'; major: number }
	| { status: 'noCompiler' };

export interface JavaCheckOptions {
	/** The user's Java run command. Its first word is the program. */
	command: string;
	/** Runs a program without a shell. Resolves stdout and stderr as one text, or rejects. */
	exec: (program: string, args: string[]) => Promise<string>;
	minimum: number;
	/** Looks the program up on PATH. Returns its full path or null. */
	findProgram: (program: string) => string | null;
}

interface JavaFacts {
	major: number;
	hasCompiler: boolean;
}

const factsByPath = new Map<string, JavaFacts>();

/** Forgets what was learned about each Java, so the next check asks again. */
export function clearJavaCheckCache(): void {
	factsByPath.clear();
}

function programOf(command: string): string {
	try {
		return splitCommand(command)[0] ?? '';
	} catch {
		return '';
	}
}

async function readFacts(path: string, exec: JavaCheckOptions['exec']): Promise<JavaFacts | null> {
	const cached = factsByPath.get(path);
	if (cached) return cached;
	let major: number | null = null;
	try {
		major = parseJavaVersion(await exec(path, ['-version']));
	} catch {
		return null;
	}
	if (major === null) return null;
	let hasCompiler = false;
	try {
		hasCompiler = hasCompilerModules(await exec(path, ['--list-modules']));
	} catch {
		// Java 8 and older have no module list, and a broken Java cannot compile.
	}
	const facts = { major, hasCompiler };
	factsByPath.set(path, facts);
	return facts;
}

/**
 * Finds out whether the configured Java can be used.
 * The sources check (`lib/src.zip`) is not done here: `hasSources` stays unset for now.
 */
export async function checkJava(options: JavaCheckOptions): Promise<JavaCheckResult> {
	const program = programOf(options.command);
	const path = program === '' ? null : options.findProgram(program);
	if (path === null) return { status: 'missing' };
	const facts = await readFacts(path, options.exec);
	if (facts === null) return { status: 'missing' };
	if (facts.major < options.minimum) return { status: 'tooOld', major: facts.major };
	if (!facts.hasCompiler) return { status: 'noCompiler' };
	return { status: 'ok', path, major: facts.major };
}
