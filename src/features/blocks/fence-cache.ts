import { findFences, type Fence } from './find-fences';

let lastNote: string | undefined;
let lastFences: Fence[] = [];

/**
 * The fenced blocks of a note. The run bars and the line numbers both need them on every change,
 * so the last result is kept and a note is parsed once, not once for each of them.
 */
export function fencesOf(note: string): Fence[] {
	if (note !== lastNote) {
		lastFences = findFences(note);
		lastNote = note;
	}
	return lastFences;
}
