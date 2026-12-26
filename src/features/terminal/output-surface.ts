/** Where a block's output is shown. */
export interface OutputSurface {
	write(stream: 'stdout' | 'stderr' | 'input', text: string): void;
	/** Shows text being typed at the end of the output, with a caret. Nothing removes it. */
	setDraft(text: string | null): void;
	clear(): void;
	focus(): void;
	dispose(): void;
}
