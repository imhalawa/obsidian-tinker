export interface CompletionRequest {
	/** The language key from the settings, such as `python`. */
	language: string;
	/** Code of the block the cursor is in. */
	blockText: string;
	/** Cursor position in `blockText`. */
	offsetInBlock: number;
	/** Code of the earlier blocks of the same language in the note, in order. */
	earlierBlocks: string[];
	/** True when the person asked for the list (Ctrl-Space) instead of typing. */
	explicit?: boolean;
}

/** Whole lines that go into the block, such as an import. */
export interface AddedLines {
	/** The line of the block they go before, counted from 0. */
	beforeLine: number;
	lines: readonly string[];
}

export interface CompletionItem {
	label: string;
	detail?: string;
	kind?: string;
	/** Text to put in the note when it differs from the label. */
	insertText?: string;
	/** What accepting the item adds elsewhere in the block. */
	addedLines?: readonly AddedLines[];
	/** Higher is listed first: this block, then earlier blocks, then keywords. */
	rank?: number;
}

export interface CompletionAnswer {
	/** Name of the source, shown above the list. */
	label: string;
	items: CompletionItem[];
}

/** One way to find completions. It must never run the user's program. */
export interface CompletionSource {
	complete(request: CompletionRequest): Promise<CompletionAnswer | null>;
}
