export interface BarHandle {
	/** Returns whether the output could take focus. */
	focusOutput(): boolean;
}

/** Knows which bars are on screen, so a command can move focus into the output of a block. */
export class BarDirectory {
	private readonly bars = new Map<string, Set<BarHandle>>();

	private checkPending = false;

	/**
	 * `onEmpty` is called when the last bar of a block goes away, so closed notes can be let go.
	 * A redrawn note drops its old bar before the new one is added, so the call is handed to
	 * `defer` first. Many removals in a row ask for one call.
	 */
	constructor(
		private readonly onEmpty: () => void = () => undefined,
		private readonly defer: (run: () => void) => void = (run) => run(),
	) {}

	add(path: string, index: number, handle: BarHandle): () => void {
		const key = `${path}\u0000${index}`;
		const handles = this.bars.get(key) ?? new Set<BarHandle>();
		handles.add(handle);
		this.bars.set(key, handles);
		return () => {
			handles.delete(handle);
			if (handles.size === 0 && this.bars.get(key) === handles) {
				this.bars.delete(key);
				this.requestCheck();
			}
		};
	}

	private requestCheck(): void {
		if (this.checkPending) return;
		this.checkPending = true;
		this.defer(() => {
			this.checkPending = false;
			this.onEmpty();
		});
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
