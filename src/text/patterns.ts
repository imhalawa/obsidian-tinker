// The only file in src that may contain a regular expression.
// Every pattern has a name that says what it matches. Prefer plain string code when it is as clear.

const escapeCharacter = String.fromCharCode(27);

/** Color and cursor codes a program prints, including one cut off by a line break or the end of a chunk. */
export const terminalEscapeCode = new RegExp(
	`${escapeCharacter}(?:\\[[0-?]*[ -/]*[@-~]|[@-Z\\\\-_]|\\[[0-?]*[ -/]*(?=[\\r\\n])|\\[[0-?]*[ -/]*$|\\[?$)`,
	'g',
);

/** The start of a color or cursor code that is cut off at the end of a chunk. */
export const unfinishedEscapeCode = new RegExp(`${escapeCharacter}(?:\\[[0-?]*[ -/]*)?$`);

/** The rest of a color or cursor code: parameters and intermediates, then a final character if it is there. */
export const escapeCodeRest = /^[0-?]*[ -/]*[@-~]?/;

/** One run of white space characters. */
export const whitespaceRun = /\s+/;

/** A single white space character. */
export const whitespaceCharacter = /\s/;

/** A language name that would break a fence: white space or a fence character. */
export const fenceBreakingCharacter = /[\s`~]/;

/** A settings key such as `languages.0.command`. */
export const languageSettingKey = /^languages\.(\d+)\.(\w+)$/;

/** A file extension without the dot, such as `java` or `c++`. */
export const fileExtension = /^[A-Za-z0-9_+-]+$/;

/** A word being typed in code: letters, digits, `_` and `$`. May be empty. */
export const typedWord = /^[\p{L}\p{N}_$]*$/u;

/** One character of a name in code: a letter, digit or combining mark of any script, `_` or `$`. */
export const nameCharacter = /^[\p{L}\p{M}\p{N}_$]$/u;

/** A name that starts with a digit, which makes it a number. */
export const startsWithDigit = /^\p{N}/u;

/** One line break in any of the three common forms. */
export const lineBreak = /\r\n|\r|\n/;

/** The numbers inside a color code, such as `1;31`. The code itself is `ESC [ numbers m`. */
export const colorCodeNumbers = new RegExp(`^${escapeCharacter}\\[([0-9;:]*)m$`);
