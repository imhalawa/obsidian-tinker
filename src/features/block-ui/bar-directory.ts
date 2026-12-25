export interface BarHandle {
	focusOutput(): void;
}

/** Knows which bars are on screen, so a command can move focus into the output of a block. */
export class BarDirectory {
	private readonly bars = new Map<string, Set<BarHandle>>();

	add(path: string, index: number, handle: BarHandle): () => void {
		const key = `${path}\u0000${index}`;
		const handles = this.bars.get(key) ?? new Set<BarHandle>();
		handles.add(handle);
		this.bars.set(key, handles);
		return () => {
			handles.delete(handle);
			if (handles.size === 0) this.bars.delete(key);
		};
	}

	focusOutput(path: string, index: number): boolean {
		const handles = this.bars.get(`${path}\u0000${index}`);
		const first = handles ? [...handles][0] : undefined;
		first?.focusOutput();
		return first !== undefined;
	}
}
