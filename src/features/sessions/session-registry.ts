import { BlockSession, type Scheduler } from '../block-session';
import { findLanguage } from '../language-map';
import { hashCode, type SavedOutputStore } from '../saved-output';
import type { RunHandle, RunListeners, RunRequest } from '../runner';
import type { TinkerSettings } from '../settings';

export interface SessionRegistryDependencies {
	getSettings(): TinkerSettings;
	tempRoot: string;
	workingDirectory(): string;
	store: SavedOutputStore;
	persist(): void;
	now(): number;
	scheduler: Scheduler;
	start(request: RunRequest, listeners: RunListeners): RunHandle;
}

export type RunOutcome = { kind: 'started' } | { kind: 'unknown-language'; language: string };

const keyOf = (path: string, index: number) => `${path}\u0000${index}`;

/** One session per block of a note, created when first seen and kept until the note goes away. */
export class SessionRegistry {
	private readonly sessions = new Map<string, BlockSession>();

	constructor(private readonly dependencies: SessionRegistryDependencies) {}

	sessionFor(path: string, index: number, code: string): BlockSession {
		const key = keyOf(path, index);
		const existing = this.sessions.get(key);
		if (existing) return existing;
		const settings = this.dependencies.getSettings();
		const session = new BlockSession({
			start: (request, listeners) => this.dependencies.start(request, listeners),
			scheduler: this.dependencies.scheduler,
			waitingAfterMilliseconds: settings.waitingMilliseconds,
			maxLines: settings.maxOutputLines,
		});
		const saved = this.dependencies.store.find(path, index, hashCode(code));
		if (saved) {
			session.restore({
				lines: saved.entry.lines,
				exitCode: saved.entry.exitCode,
				signal: saved.entry.signal ?? null,
				durationMs: saved.entry.durationMs,
			});
		}
		this.sessions.set(key, session);
		return session;
	}

	/** True when the saved output of this block was made by different code. */
	isOlderCode(path: string, index: number, code: string): boolean {
		return this.dependencies.store.find(path, index, hashCode(code))?.olderCode ?? false;
	}

	run(path: string, index: number, language: string, code: string): RunOutcome {
		const entry = findLanguage(this.dependencies.getSettings().languages, language);
		if (!entry) return { kind: 'unknown-language', language };
		const session = this.sessionFor(path, index, code);
		if (session.state.kind === 'running') return { kind: 'started' };
		session.run({
			entry,
			code,
			workingDirectory: this.dependencies.workingDirectory(),
			tempRoot: this.dependencies.tempRoot,
		});
		void session.settled().then(() => this.saveResult(path, index, code, session));
		return { kind: 'started' };
	}

	clear(path: string, index: number): void {
		this.sessions.get(keyOf(path, index))?.clear();
		this.dependencies.store.forget(path, index);
		this.dependencies.persist();
	}

	rename(oldPath: string, newPath: string): void {
		this.dependencies.store.rename(oldPath, newPath);
		for (const [key, session] of [...this.sessions]) {
			const [path = '', index = ''] = key.split('\u0000');
			if (path !== oldPath) continue;
			this.sessions.delete(key);
			this.sessions.set(keyOf(newPath, Number(index)), session);
		}
		this.dependencies.persist();
	}

	removeNote(path: string): void {
		for (const [key, session] of [...this.sessions]) {
			if (key.split('\u0000')[0] !== path) continue;
			session.dispose();
			this.sessions.delete(key);
		}
		this.dependencies.store.removeNote(path);
		this.dependencies.persist();
	}

	/** Stops programs that belong to notes that are not open in any pane any more. */
	stopClosedNotes(openPaths: ReadonlySet<string>): void {
		for (const [key, session] of this.sessions) {
			const path = key.split('\u0000')[0] ?? '';
			if (!openPaths.has(path) && session.state.kind === 'running') void session.stop();
		}
	}

	runningCount(): number {
		return [...this.sessions.values()].filter((session) => session.state.kind === 'running')
			.length;
	}

	disposeAll(): void {
		for (const session of this.sessions.values()) session.dispose();
		this.sessions.clear();
	}

	private saveResult(path: string, index: number, code: string, session: BlockSession): void {
		const { state } = session;
		if (state.kind !== 'finished' && state.kind !== 'failed' && state.kind !== 'stopped')
			return;
		this.dependencies.store.save(path, index, {
			codeHash: hashCode(code),
			exitCode: state.kind === 'stopped' ? null : state.exitCode,
			...(state.kind === 'failed' && state.signal ? { signal: state.signal } : {}),
			durationMs: state.durationMs,
			savedAt: this.dependencies.now(),
			lines: session.log.lines(),
		});
		this.dependencies.persist();
	}
}
