/** A zero-based position. `character` counts UTF-16 code units, as in JavaScript strings and LSP. */
export interface Position {
	line: number;
	character: number;
}

export interface Range {
	start: Position;
	end: Position;
}

/** How the start of one physical note line differs from its body line. */
export interface LinePrefix {
	/** Characters removed from the start of the note line, such as a list indent. */
	removed: number;
	/** Spaces the parser added for the columns left over from a tab it removed only partly. */
	padding: number;
}

/** The part of a fence that position mapping needs. */
export interface BlockLocation {
	/** Zero-based note line of the opening fence. */
	openLine: number;
	/** Zero-based note line of the closing fence. It tells how many physical body lines exist. */
	closeLine: number;
	/** One for each physical body line. */
	prefixes: LinePrefix[];
	/** Code with the prefixes already removed. Lines may end in `\r`. */
	body: string;
}

export interface VirtualFile {
	text: string;
	/** Lines in `text` before the block's own body. */
	lineOffset: number;
}
