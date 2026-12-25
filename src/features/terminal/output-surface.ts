/** Where a block's output is shown. */
export interface OutputSurface {
	write(stream: 'stdout' | 'stderr' | 'input', text: string): void;
	clear(): void;
	focus(): void;
	dispose(): void;
}
