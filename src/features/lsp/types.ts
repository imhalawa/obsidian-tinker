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
	/** Zero-based note line of the closing fence. It tells how many physical body lines exist. */
	closeLine: number;
	/** Characters removed from the start of each physical body line, such as a list indent. */
	prefixWidths: number[];
	/** Code with the prefixes already removed. Lines may end in `\r`. */
	body: string;
}

export interface VirtualFile {
	text: string;
	/** Lines in `text` before the block's own body. */
	lineOffset: number;
}
