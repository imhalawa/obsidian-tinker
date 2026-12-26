import { describe, expect, it } from 'vitest';
import { restartJavaSession } from '../../../src/features/sessions';

function setup(restart: (note: string, language: string) => Promise<unknown>) {
	const calls: string[] = [];
	const notices: string[] = [];
	const manager = {
		restart: (note: string, language: string) => {
			calls.push(`${note} ${language}`);
			return restart(note, language);
		},
	};
	return { manager, calls, notices, notify: (message: string) => void notices.push(message) };
}

describe('restartJavaSession', () => {
	it('restarts the Java session of the note and says nothing when it worked', async () => {
		const { manager, calls, notices, notify } = setup(() => Promise.resolve());
		expect(await restartJavaSession(manager, 'a.md', notify)).toBe(true);
		expect(calls).toEqual(['a.md java']);
		expect(notices).toEqual([]);
	});

	it('says why the session could not be restarted', async () => {
		const { manager, notices, notify } = setup(() =>
			Promise.reject(new Error('Tinker needs Java 11 or newer.')),
		);
		expect(await restartJavaSession(manager, 'a.md', notify)).toBe(false);
		expect(notices).toEqual([
			'Could not restart the Java session: Tinker needs Java 11 or newer.',
		]);
	});
});
