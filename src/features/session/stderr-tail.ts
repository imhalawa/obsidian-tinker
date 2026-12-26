import { splitLines } from '../../text';

export interface StderrTail {
	push(text: string): void;
	/** The last non-empty lines, oldest first. */
	lines(count: number): string[];
}

/** Keeps the end of a stream and forgets the rest, so a driver that never stops printing costs no memory. */
export function createStderrTail(limitCharacters: number): StderrTail {
	let kept = '';
	let cutAtStart = false;
	return {
		push(text) {
			kept += text;
			if (kept.length > limitCharacters) {
				kept = kept.slice(kept.length - limitCharacters);
				cutAtStart = true;
			}
		},
		lines(count) {
			const all = splitLines(kept).filter((line) => line.trim() !== '');
			// The first line may start in the part that was forgotten.
			const whole = cutAtStart ? all.slice(1) : all;
			return whole.slice(Math.max(whole.length - count, 0));
		},
	};
}
