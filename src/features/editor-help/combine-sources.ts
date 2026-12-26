import type { CompletionSource } from './completion-source';

/** Asks the sources in tier order and gives the first answer that has items. A failing source is skipped. */
export function combineSources(sources: readonly CompletionSource[]): CompletionSource {
	return {
		async complete(request) {
			for (const source of sources) {
				try {
					const answer = await source.complete(request);
					if (answer && answer.items.length > 0) return answer;
				} catch {
					// The popup never fails because one source did. The next tier answers.
				}
			}
			return null;
		},
	};
}
