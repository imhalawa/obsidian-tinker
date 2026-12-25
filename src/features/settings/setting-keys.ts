import { parseLanguageSettingKey } from '../../text';
import type { LanguageEntry } from '../language-map';
import type { TinkerSettings } from './tinker-settings';

type LanguageField = 'key' | 'command' | 'extension' | 'serverCommand';
const languageFields: readonly string[] = ['key', 'command', 'extension', 'serverCommand'];
const numberKeys = ['maxOutputLines', 'terminalLines'] as const;

function parseLanguageKey(key: string): { position: number; field: LanguageField } | null {
	const parsed = parseLanguageSettingKey(key);
	if (!parsed || !languageFields.includes(parsed.field)) return null;
	return { position: parsed.position, field: parsed.field as LanguageField };
}

const isNumberKey = (key: string): key is (typeof numberKeys)[number] =>
	(numberKeys as readonly string[]).includes(key);

/** Reads a value by the key the settings page uses, such as `languages.0.command`. */
export function readSettingValue(settings: TinkerSettings, key: string): unknown {
	if (isNumberKey(key)) return settings[key];
	const parsed = parseLanguageKey(key);
	if (!parsed) return undefined;
	const entry: LanguageEntry | undefined = settings.languages[parsed.position];
	if (!entry) return undefined;
	return entry[parsed.field] ?? '';
}

/** Writes a value by key. Wrong keys and wrong kinds of value are ignored. */
export function writeSettingValue(settings: TinkerSettings, key: string, value: unknown): void {
	if (isNumberKey(key)) {
		if (typeof value === 'number' && Number.isInteger(value) && value >= 1)
			settings[key] = value;
		return;
	}
	const parsed = parseLanguageKey(key);
	const entry = parsed ? settings.languages[parsed.position] : undefined;
	if (!parsed || !entry || typeof value !== 'string') return;
	if (parsed.field === 'serverCommand') {
		if (value.trim() === '') delete entry.serverCommand;
		else entry.serverCommand = value;
		return;
	}
	entry[parsed.field] = parsed.field === 'command' ? value : value.trim();
}
