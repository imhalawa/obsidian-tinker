import { isWhitespace } from '../../text';

const keyword = 'package';

const isIdentifierPart = (character: string): boolean =>
	character === '_' ||
	character === '$' ||
	character.toLowerCase() !== character.toUpperCase() ||
	(character >= '0' && character <= '9');

/**
 * True when a package declaration opens the code, after blank space and comments.
 * The Java driver refuses such a block, so it runs on its own instead. This reads the code the
 * same way as the driver does.
 */
export function hasPackageLine(code: string): boolean {
	let position = 0;
	while (position < code.length) {
		const character = code.charAt(position);
		if (isWhitespace(character)) {
			position++;
		} else if (code.startsWith('//', position)) {
			const end = code.indexOf('\n', position);
			position = end < 0 ? code.length : end;
		} else if (code.startsWith('/*', position)) {
			const end = code.indexOf('*/', position + 2);
			position = end < 0 ? code.length : end + 2;
		} else {
			const after = code.charAt(position + keyword.length);
			return code.startsWith(keyword, position) && !isIdentifierPart(after);
		}
	}
	return false;
}
