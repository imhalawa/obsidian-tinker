export interface BarHandle {
	/** Returns whether the output could take focus. */
	focusOutput(): boolean;
}

/** Knows which bars are on screen, so a command can move focus into the output of a block. */
export class BarDirectory {
	private readonly bars = new Map<string, Set<BarHandle>>();

	/** `onEmpty` is called when the last bar of a block goes away, so closed notes can be let go. */
	constructor(private readonly onEmpty: () => void = () => undefined) {}

	add(path: string, index: number, handle: BarHandle): () => void {
		const key = `${path}\u0000${index}`;
		const handles = this.bars.get(key) ?? new Set<BarHandle>();
		handles.add(handle);
		this.bars.set(key, handles);
		return () => {
			handles.delete(handle);
			if (handles.size === 0 && this.bars.get(key) === handles) {
				this.bars.delete(key);
				this.onEmpty();
			}
		};
	}

	/** True while a bar of this block is on screen. */
	has(path: string, index: number): boolean {
		return (this.bars.get(`${path}\u0000${index}`)?.size ?? 0) > 0;
	}

	focusOutput(path: string, index: number): boolean {
		const handles = this.bars.get(`${path}\u0000${index}`);
		return [...(handles ?? [])].some((handle) => handle.focusOutput());
	}
}
