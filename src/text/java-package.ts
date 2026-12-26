const keyword = 'package';

const isWhite = (character: string): boolean => character.trim() === '';

const isIdentifierStart = (character: string): boolean =>
	character === '_' || character === '$' || character.toLowerCase() !== character.toUpperCase();

const isIdentifierPart = (character: string): boolean =>
	isIdentifierStart(character) || (character >= '0' && character <= '9');

/** Moves past white space and comments. */
function skipBlank(code: string, from: number): number {
	let position = from;
	while (position < code.length) {
		if (isWhite(code.charAt(position))) {
			position++;
		} else if (code.startsWith('//', position)) {
			const end = code.indexOf('\n', position);
			position = end < 0 ? code.length : end;
		} else if (code.startsWith('/*', position)) {
			const end = code.indexOf('*/', position + 2);
			position = end < 0 ? code.length : end + 2;
		} else {
			break;
		}
	}
	return position;
}

function readIdentifier(code: string, from: number): string {
	if (!isIdentifierStart(code.charAt(from))) return '';
	let end = from + 1;
	while (end < code.length && isIdentifierPart(code.charAt(end))) end++;
	return code.slice(from, end);
}

/**
 * The folder names that a Java file with this package line has to sit in, from the outside in.
 * Java 22 and newer check that the folder matches the package. An empty list means no package
 * line, or one that is not plain names, so the file stays where it is.
 */
export function javaPackageFolders(code: string): string[] {
	let position = skipBlank(code, 0);
	if (!code.startsWith(keyword, position)) return [];
	position += keyword.length;
	if (isIdentifierPart(code.charAt(position))) return [];
	const folders: string[] = [];
	for (;;) {
		position = skipBlank(code, position);
		const name = readIdentifier(code, position);
		if (name === '') return [];
		folders.push(name);
		position = skipBlank(code, position + name.length);
		const next = code.charAt(position);
		if (next === ';') return folders;
		if (next !== '.') return [];
		position++;
	}
}
