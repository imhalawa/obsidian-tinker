// The only file in src that may contain a regular expression.
// Every pattern has a name that says what it matches. Prefer plain string code when it is as clear.

const escapeCharacter = String.fromCharCode(27);

/** Color and cursor codes a program prints, including one cut off at the end of a chunk. */
export const terminalEscapeCode = new RegExp(
	`${escapeCharacter}(?:\\[[0-?]*[ -/]*[@-~]|[@-Z\\\\-_]|\\[[0-?]*[ -/]*$|\\[?$)`,
	'g',
);

/** The start of a color or cursor code that is cut off at the end of a chunk. */
export const unfinishedEscapeCode = new RegExp(`${escapeCharacter}(?:\\[[0-?]*[ -/]*)?$`);

/**
 * The opening line of a fenced block: indent and quote markers, then list markers,
 * three or more fence characters, the rest.
 */
export const openingFenceLine =
	/^((?:[ \t]|>[ \t]?)*(?:(?:[-+*]|\d{1,9}[.)])[ \t]+)*)(`{3,}|~{3,})([^\r]*)$/;

/** A line that starts a list item: indent, the bullet or number, the white space after it. */
export const listMarkerLine = /^([ \t]*)([-+*]|\d{1,9}[.)])([ \t]+|$)/;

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
