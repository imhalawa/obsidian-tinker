import type { SessionManager } from '../session';

const isInside = (note: string, path: string) => note === path || note.startsWith(`${path}/`);

/**
 * Ends the sessions of a note, or of every note inside a folder, after a rename or a delete.
 * The manager keys its sessions by note path and cannot move one, so the blocks start a new one.
 */
export function endSessionsInside(manager: SessionManager, path: string): void {
	const notes = new Set(manager.sessions().map(({ note }) => note));
	for (const note of notes)
		if (isInside(note, path)) void manager.stopNote(note).catch(() => undefined);
}
