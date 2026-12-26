/** A zero-based position. `character` counts UTF-16 code units, as in JavaScript strings and LSP. */
export interface Position {
	line: number;
	character: number;
}

export interface Range {
	start: Position;
	end: Position;
}

/** The part of a fence that position mapping needs. */
export interface BlockLocation {
	/** Zero-based note line of the opening fence. */
	openLine: number;
	/** Text removed from the start of every body line, such as a list indent. */
	prefix: string;
	/** Code with the prefix already removed. Lines may end in `\r`. */
	body: string;
}

export interface VirtualFile {
	text: string;
	/** Lines in `text` before the block's own body. */
	lineOffset: number;
}
