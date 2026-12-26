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

/** The opening line of a fenced block: indent or quote markers, three or more fence characters, the rest. */
export const openingFenceLine = /^((?:[ \t]|>[ \t]?)*)(`{3,}|~{3,})([^\r]*)$/;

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

/** One line break in any of the three common forms. */
export const lineBreak = /\r\n|\r|\n/;

/** The numbers inside a color code, such as `1;31`. The code itself is `ESC [ numbers m`. */
export const colorCodeNumbers = new RegExp(`^${escapeCharacter}\\[([0-9;:]*)m$`);
