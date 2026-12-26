/** The part of the session manager that a restart needs. */
export interface Restartable {
	restart(note: string, languageKey: string): Promise<unknown>;
}

/** Restarts the Java session of a note. When that fails, the user is told why. Never rejects. */
export async function restartJavaSession(
	manager: Restartable,
	note: string,
	notify: (message: string) => void,
): Promise<void> {
	try {
		await manager.restart(note, 'java');
	} catch (error) {
		const reason = error instanceof Error ? error.message : String(error);
		notify(`Could not restart the Java session: ${reason}`);
	}
}
