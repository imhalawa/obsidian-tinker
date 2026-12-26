import { splitCommand } from '../language-map';
import { missingModules, parseJavaVersion, type RequiredModule } from './parse-java-output';

export type JavaCheckResult =
	| { status: 'ok'; path: string; major: number; hasSources?: boolean }
	| { status: 'missing'; command: string }
	| { status: 'tooOld'; major: number }
	| { status: 'noCompiler'; missingModules: RequiredModule[] }
	/** Java is a script that cannot start without a shell. */
	| { status: 'cannotStart'; command: string; path: string; message: string }
	/** Java was found but a check did not run or gave no answer. */
	| { status: 'unknown'; command: string; path: string };

export interface JavaCheckOptions {
	/** The user's Java run command. Its first word is the program. */
	command: string;
	/** Runs a program without a shell. Resolves stdout and stderr as one text, or rejects. */
	exec: (program: string, args: string[]) => Promise<string>;
	minimum: number;
	/** Looks the program up on PATH. Returns its full path or null. */
	findProgram: (program: string) => string | null;
	platform: NodeJS.Platform;
}

interface JavaFacts {
	major: number;
	missing: RequiredModule[];
}

/** Facts, or null when Java could not be asked. */
type Answer = JavaFacts | null;

const inFlight = new Map<string, Promise<Answer>>();

function programOf(command: string): string {
	try {
		return splitCommand(command)[0] ?? '';
	} catch {
		return '';
	}
}

function isScript(path: string): boolean {
	const lower = path.toLowerCase();
	return lower.endsWith('.cmd') || lower.endsWith('.bat');
}

async function askJava(path: string, exec: JavaCheckOptions['exec']): Promise<Answer> {
	try {
		const major = parseJavaVersion(await exec(path, ['-version']));
		if (major === null) return null;
		// Before Java 9 there are no modules and no `--list-modules`.
		if (major < 9) return { major, missing: missingModules('') };
		return { major, missing: missingModules(await exec(path, ['--list-modules'])) };
	} catch {
		return null;
	}
}

/** Runs one check per path at a time. The result is forgotten as soon as it settles. */
function readAnswer(path: string, exec: JavaCheckOptions['exec']): Promise<Answer> {
	const existing = inFlight.get(path);
	if (existing) return existing;
	const pending = askJava(path, exec).finally(() => {
		inFlight.delete(path);
	});
	inFlight.set(path, pending);
	return pending;
}

/**
 * Finds out whether the configured Java can be used.
 * The sources check (`lib/src.zip`) is not done here: `hasSources` stays unset for now.
 */
export async function checkJava(options: JavaCheckOptions): Promise<JavaCheckResult> {
	const { command } = options;
	const program = programOf(command);
	const path = program === '' ? null : options.findProgram(program);
	if (path === null) return { status: 'missing', command };
	if (options.platform === 'win32' && isScript(path)) {
		return {
			status: 'cannotStart',
			command,
			path,
			message: `Tinker cannot start ${path} because it is a script. Point the Java command at java.exe.`,
		};
	}
	const facts = await readAnswer(path, options.exec);
	if (facts === null) return { status: 'unknown', command, path };
	if (facts.major < options.minimum) return { status: 'tooOld', major: facts.major };
	if (facts.missing.length > 0) return { status: 'noCompiler', missingModules: facts.missing };
	return { status: 'ok', path, major: facts.major };
}
