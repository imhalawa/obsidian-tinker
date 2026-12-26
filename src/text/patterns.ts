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

/**
 * The opening line of a fenced block: indent, quote markers and list markers in any order,
 * three or more fence characters, the rest.
 */
export const openingFenceLine = /^((?:[ \t>]|(?:[-+*]|\d{1,9}[.)])[ \t])*)(`{3,}|~{3,})([^\r]*)$/;

/** A line that starts a list item: indent, the bullet or number, the white space after it. */
export const listMarkerLine = /^([ \t]*)([-+*]|\d{1,9}[.)])([ \t]+|$)/;

/** The marker of an ordered list item: the start number and the dot or bracket after it. */
export const orderedListMarker = /^(\d{1,9})[.)]$/;

/** A heading line: up to three spaces, one to six hash marks, then white space or the end. */
export const headingLine = /^ {0,3}#{1,6}(?:[ \t]|$)/;

/** A thematic break: three or more of one of `-`, `*` or `_`, with white space allowed between. */
export const thematicBreakLine = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;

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
