import type { Transaction } from '@codemirror/state';
import type { ViewUpdate } from '@codemirror/view';

const userEvents = ['input', 'delete', 'move', 'undo', 'redo'];

/** Whether CodeMirror says the person at the keyboard made this change. */
export function isUserEdit(transaction: Transaction): boolean {
	return userEvents.some((event) => transaction.isUserEvent(event));
}

/**
 * Whether the user changed the note. Obsidian's own edits, such as a paste, may not say so to
 * CodeMirror, so any change in the focused editor counts too. Loading a note is neither.
 */
export function editedByUser(update: ViewUpdate, noteChanged: boolean): boolean {
	if (update.transactions.some((one) => one.docChanged && isUserEdit(one))) return true;
	return !noteChanged && update.view.hasFocus && update.startState.doc.length > 0;
}
