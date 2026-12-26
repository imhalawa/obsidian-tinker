import { defaultLanguages, type LanguageEntry } from '../language-map';

export interface TinkerSettings {
	languages: LanguageEntry[];
	/** True once the user has accepted the first-run notice. */
	noticeAccepted: boolean;
	maxOutputLines: number;
	terminalLines: number;
	waitingMilliseconds: number;
	showLineNumbers: boolean;
	wrapLines: boolean;
	/** Java blocks of one note run in one session and see each other's definitions. */
	shareJavaDefinitions: boolean;
	/** Shift+Enter inside a block runs it and moves to the next block. */
	shiftEnterRuns: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseEnvironment(value: unknown): Record<string, string> | null | undefined {
	if (value === undefined) return undefined;
	if (!isRecord(value)) return null;
	const entries = Object.entries(value);
	if (entries.some(([, text]) => typeof text !== 'string')) return null;
	return Object.fromEntries(entries as [string, string][]);
}

function parseLanguage(value: unknown): LanguageEntry | null {
	if (!isRecord(value)) return null;
	const { key, command, extension, serverCommand, env } = value;
	if (typeof key !== 'string' || typeof command !== 'string' || typeof extension !== 'string')
		return null;
	if (serverCommand !== undefined && typeof serverCommand !== 'string') return null;
	const environment = parseEnvironment(env);
	if (environment === null) return null;
	return {
		key,
		command,
		extension,
		...(serverCommand === undefined ? {} : { serverCommand }),
		...(environment === undefined ? {} : { env: environment }),
	};
}

function wholeNumber(value: unknown, minimum: number, fallback: number): number {
	return typeof value === 'number' && Number.isInteger(value) && value >= minimum
		? value
		: fallback;
}

/** A language needs a name, and the first language with a name wins when two share it. */
function isUsableName(
	entry: LanguageEntry,
	position: number,
	all: readonly LanguageEntry[],
): boolean {
	if (entry.key === '') return false;
	const name = entry.key.toLowerCase();
	return all.findIndex((other) => other.key.toLowerCase() === name) === position;
}

/** Turns whatever was saved into valid settings. Unknown data never throws. */
export function parseSettings(data: unknown, platform: NodeJS.Platform): TinkerSettings {
	const saved = isRecord(data) ? data : {};
	const languages = Array.isArray(saved['languages'])
		? saved['languages']
				.map(parseLanguage)
				.filter((entry): entry is LanguageEntry => entry !== null)
				.filter((entry, position, all) => isUsableName(entry, position, all))
		: defaultLanguages(platform);
	return {
		languages,
		noticeAccepted: saved['noticeAccepted'] === true,
		maxOutputLines: wholeNumber(saved['maxOutputLines'], 1, 5000),
		terminalLines: wholeNumber(saved['terminalLines'], 1, 16),
		waitingMilliseconds: wholeNumber(saved['waitingMilliseconds'], 50, 400),
		showLineNumbers: saved['showLineNumbers'] !== false,
		wrapLines: saved['wrapLines'] !== false,
		shareJavaDefinitions: saved['shareJavaDefinitions'] !== false,
		shiftEnterRuns: saved['shiftEnterRuns'] !== false,
	};
}
