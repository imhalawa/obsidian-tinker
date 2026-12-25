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
	/** True while a bar of the block is on screen, in any view. Such a session is never let go. */
	now(): number;
	scheduler: Scheduler;
	start(request: RunRequest, listeners: RunListeners): RunHandle;
}

export type RunOutcome = { kind: 'started' } | { kind: 'unknown-language'; language: string };

const keyOf = (path: string, index: number) => `${path}\u0000${index}`;

const isInside = (path: string, folder: string) => path === folder || path.startsWith(`${folder}/`);

interface Slot {
	session: BlockSession;
	/** Changes when the note is renamed. */
	path: string;
	index: number;
	/** How many bars show this block. A rename moves the slot, so the count stays right. */
	holds: number;
	/** The run a stop for a closed note was asked for, so a later run is stopped on its own. */
	releasingRun?: number;
	/** Counts the runs started. */
	runs: number;
	/** The code of the run in progress. */
	runCode?: string;
}

/** One session per block of a note, created when first seen and kept until the note goes away. */
export class SessionRegistry {
	private readonly slots = new Map<string, Slot>();

	constructor(private readonly dependencies: SessionRegistryDependencies) {}

	sessionFor(path: string, index: number, code: string): BlockSession {
		const existing = this.slots.get(keyOf(path, index));
		if (existing) return existing.session;
		const session = new BlockSession({
			start: (request, listeners) => this.dependencies.start(request, listeners),
			scheduler: this.dependencies.scheduler,
			waitingAfterMilliseconds: () => this.dependencies.getSettings().waitingMilliseconds,
			maxLines: () => this.dependencies.getSettings().maxOutputLines,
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
		this.slots.set(keyOf(path, index), { session, path, holds: 0, runs: 0, index });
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
		const slot = this.slots.get(keyOf(path, index));
		if (slot) {
			slot.runCode = code;
			slot.runs++;
		}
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
		// Obsidian refuses to rename onto an existing note, so nothing at the new path needs to go.
		this.dependencies.store.rename(oldPath, newPath);
		for (const [key, slot] of [...this.slots]) {
			if (!isInside(slot.path, oldPath)) continue;
			this.slots.delete(key);
			slot.path = newPath + slot.path.slice(oldPath.length);
			const target = keyOf(slot.path, slot.index);
			const displaced = this.slots.get(target);
			if (displaced && displaced !== slot) displaced.session.dispose();
			this.slots.set(target, slot);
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

	/**
	 * Stops programs that belong to notes that are not open in any pane any more. Sessions that
	 * no bar shows and that have saved output are let go once settled; saved output brings them
	 * back. Memory stays bounded this way.
	 */
	stopClosedNotes(openPaths: ReadonlySet<string>, stopRunning = true): void {
		for (const slot of [...this.slots.values()]) {
			if (openPaths.has(slot.path) || slot.holds > 0) continue;
			const { session } = slot;
			if (session.state.kind !== 'running') {
				this.letGo(slot);
				continue;
			}
			if (!stopRunning) continue;
			// One stop for each run, however often the notes are checked.
			if (slot.releasingRun === slot.runs) continue;
			const run = slot.runs;
			slot.releasingRun = run;
			// Taken before stopping, so a later run of the same block is not waited for.
			const ended = session.settled();
			const done = () => {
				if (slot.runs === run) this.letGo(slot);
			};
			void Promise.all([session.stop(), ended]).then(done, done);
		}
	}

	/** Lets a bar show a block until the returned function is called. */
	hold(path: string, index: number): () => void {
		const slot = this.slots.get(keyOf(path, index));
		if (!slot) return () => undefined;
		slot.holds++;
		let released = false;
		return () => {
			if (released) return;
			released = true;
			slot.holds--;
		};
	}

	/** Disposes a settled session that no bar shows. Saved output brings it back. */
	private letGo(slot: Slot): void {
		const key = keyOf(slot.path, slot.index);
		if (this.slots.get(key) !== slot || slot.holds > 0) return;
		if (slot.session.state.kind === 'running') return;
		slot.session.dispose();
		this.slots.delete(key);
	}

	/** Saves what running programs printed so far, as stopped runs, for an unload that cannot wait. */
	snapshotRunning(): void {
		for (const slot of this.slots.values()) {
			const code = slot.runCode;
			const { state } = slot.session;
			if (state.kind === 'running' && code !== undefined)
				this.dependencies.store.save(slot.path, slot.index, {
					codeHash: hashCode(code),
					exitCode: null,
					durationMs: this.dependencies.scheduler.now() - state.startedAt,
					savedAt: this.dependencies.now(),
					lines: slot.session.log.lines(),
				});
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

	/** Stops everything. Slots stay until each stopped run has been saved. */
	async disposeAll(): Promise<void> {
		const slots = [...this.slots.values()];
		await Promise.allSettled(
			slots
				.filter((slot) => slot.session.state.kind === 'running')
				.map((slot) => slot.session.stop().then(() => slot.session.settled())),
		);
		for (const slot of slots) slot.session.dispose();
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
