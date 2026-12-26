import { describe, expect, it } from 'vitest';
import type { SessionManager } from '../../../src/features/session';
import { endSessionsInside } from '../../../src/features/sessions';

function setup(notes: string[]) {
	const stopped: string[] = [];
	const manager: SessionManager = {
		sessionFor: () => Promise.reject(new Error('not used')),
		restart: () => Promise.reject(new Error('not used')),
		stopSession: () => Promise.resolve(),
		stopNote: (note) => {
			stopped.push(note);
			return Promise.resolve();
		},
		stopAll: () => Promise.resolve(),
		cancelStart: () => undefined,
		stopIdleOutside: () => Promise.resolve(),
		sessions: () => notes.map((note) => ({ note, language: 'java' as const })),
	};
	return { manager, stopped };
}

describe('endSessionsInside', () => {
	it('ends the session of a note', () => {
		const { manager, stopped } = setup(['a.md', 'b.md']);
		endSessionsInside(manager, 'a.md');
		expect(stopped).toEqual(['a.md']);
	});

	it('ends the sessions of every note in a folder, and no other', () => {
		const { manager, stopped } = setup(['dir/a.md', 'dir/sub/b.md', 'dir2/c.md', 'dir.md']);
		endSessionsInside(manager, 'dir');
		expect(stopped).toEqual(['dir/a.md', 'dir/sub/b.md']);
	});

	it('ends a note once even when it has several sessions', () => {
		const { manager, stopped } = setup(['a.md', 'a.md']);
		endSessionsInside(manager, 'a.md');
		expect(stopped).toEqual(['a.md']);
	});
});
