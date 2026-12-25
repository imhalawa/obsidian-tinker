/**
 * Wraps the first-run question so that it is asked once at a time and remembered when accepted.
 * `ask` shows the question. `remember` stores the answer. A failing `remember` never blocks the run.
 */
export function createAskOnce(
	isAccepted: () => boolean,
	ask: () => Promise<boolean>,
	remember: () => Promise<void>,
	onRememberFailed: () => void,
): () => Promise<boolean> {
	let pending: Promise<boolean> | null = null;
	return () => {
		if (isAccepted()) return Promise.resolve(true);
		pending ??= ask()
			.then(async (accepted) => {
				if (accepted) await remember().catch(onRememberFailed);
				return accepted;
			})
			.finally(() => {
				pending = null;
			});
		return pending;
	};
}
