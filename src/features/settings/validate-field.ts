import { validateEntry, type LanguageEntry } from '../language-map';

export type EditableField = 'key' | 'command' | 'extension' | 'serverCommand';

const placeholder: LanguageEntry = { key: 'language', command: 'program {file}', extension: 'txt' };

/**
 * The problem with one value of one field, in words, or an empty string.
 * The other fields are replaced by valid ones, so a half-filled entry never blocks an edit.
 */
export function validateField(
	field: EditableField,
	value: string,
	otherNames: readonly string[],
): string {
	const candidate: LanguageEntry = { ...placeholder, [field]: value };
	const names = field === 'key' ? otherNames : [];
	return validateEntry(candidate, names)[0] ?? '';
}
