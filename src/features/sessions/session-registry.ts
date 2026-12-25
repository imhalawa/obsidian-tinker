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

const isInside = (path: string, folder: string) => path === folder || path.startsWith(`${folder}/`);

interface Slot {
	session: BlockSession;
	path: string;
	index: number;
}

/** One session per block of a note, created when first seen and kept until the note goes away. */
export class SessionRegistry {
	private readonly slots = new Map<string, Slot>();

	constructor(private readonly dependencies: SessionRegistryDependencies) {}

	sessionFor(path: string, index: number, code: string): BlockSession {
		const existing = this.slots.get(keyOf(path, index));
		if (existing) return existing.session;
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
		this.slots.set(keyOf(path, index), { session, path, index });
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
		void session.settled().then(() => this.saveResult(session, code));
		return { kind: 'started' };
	}

	clear(path: string, index: number): void {
		const slot = this.slots.get(keyOf(path, index));
		if (slot?.session.state.kind === 'running') return;
		slot?.session.clear();
		this.dependencies.store.forget(path, index);
		this.dependencies.persist();
	}

	/** Handles a renamed note or folder. */
	rename(oldPath: string, newPath: string): void {
		this.dependencies.store.rename(oldPath, newPath);
		for (const [key, slot] of [...this.slots]) {
			if (!isInside(slot.path, oldPath)) continue;
			this.slots.delete(key);
			const path = newPath + slot.path.slice(oldPath.length);
			const target = keyOf(path, slot.index);
			this.slots.get(target)?.session.dispose();
			this.slots.set(target, { ...slot, path });
		}
		this.dependencies.persist();
	}

	/** Handles a deleted note or folder. */
	removeNote(path: string): void {
		for (const [key, slot] of [...this.slots]) {
			if (!isInside(slot.path, path)) continue;
			slot.session.dispose();
			this.slots.delete(key);
		}
		this.dependencies.store.removeNote(path);
		this.dependencies.persist();
	}

	/** Stops programs that belong to notes that are not open in any pane any more. */
	stopClosedNotes(openPaths: ReadonlySet<string>): void {
		for (const slot of this.slots.values()) {
			if (!openPaths.has(slot.path) && slot.session.state.kind === 'running')
				slot.session.stop().catch(() => undefined);
		}
	}

	/** Stops one block if it has a session. Never creates one. */
	stop(path: string, index: number): void {
		this.slots
			.get(keyOf(path, index))
			?.session.stop()
			.catch(() => undefined);
	}

	/** Stops every running program but keeps the sessions and their output. */
	stopAll(): void {
		for (const slot of this.slots.values()) {
			if (slot.session.state.kind === 'running') slot.session.stop().catch(() => undefined);
		}
	}

	runningCount(): number {
		return [...this.slots.values()].filter((slot) => slot.session.state.kind === 'running')
			.length;
	}

	disposeAll(): void {
		for (const slot of this.slots.values()) slot.session.dispose();
		this.slots.clear();
	}

	private saveResult(session: BlockSession, code: string): void {
		const slot = [...this.slots.values()].find((candidate) => candidate.session === session);
		if (!slot) return;
		const { state } = session;
		if (state.kind !== 'finished' && state.kind !== 'failed' && state.kind !== 'stopped')
			return;
		this.dependencies.store.save(slot.path, slot.index, {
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
