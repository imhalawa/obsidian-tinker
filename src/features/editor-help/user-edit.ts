import type { Transaction } from '@codemirror/state';

const userEvents = ['input', 'delete', 'move', 'undo', 'redo'];

/** Whether CodeMirror says the person at the keyboard made this change. */
export function isUserEdit(transaction: Transaction): boolean {
	return userEvents.some((event) => transaction.isUserEvent(event));
}
