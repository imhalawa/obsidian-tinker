import { BlockSession, type Scheduler } from '../block-session';
import { findLanguage } from '../language-map';
import { hashCode, type SavedOutputStore } from '../saved-output';
import type { RunHandle, RunListeners, RunRequest } from '../runner';
import type { TinkerSettings } from '../settings';
import type { SessionRunTarget } from './session-runner';

/** Blocks that run in a session shared by the blocks of a note, instead of on their own. */
export interface SharedRunDependencies {
	/** True when a block of this language and code runs in the shared session. Read at each run. */
	accepts(languageKey: string, code: string): boolean;
	start(target: SessionRunTarget, request: RunRequest, listeners: RunListeners): RunHandle;
	/** Ends the sessions of a note, or of every note inside a folder. Their variables are lost. */
	endSessionsInside(path: string): void;
	/**
	 * Ends the sessions that no block uses and whose note is not open. Closing a note ends its
	 * programs, and a session with only variables left is one. Their variables are lost.
	 */
	endIdleSessionsOutside(open: ReadonlySet<string>): void;
}

export interface SessionRegistryDependencies {
	getSettings(): TinkerSettings;
	tempRoot: string;
	workingDirectory(): string;
	store: SavedOutputStore;
	persist(): void;
	/** Paths of the notes open in any pane right now. Read again before a session is let go. */
	openPaths(): ReadonlySet<string>;
	now(): number;
	scheduler: Scheduler;
	start(request: RunRequest, listeners: RunListeners): RunHandle;
	/** Without it every block runs on its own. */
	shared?: SharedRunDependencies;
}

export type RunOutcome = { kind: 'started' } | { kind: 'unknown-language'; language: string };

/** How long unloading waits for a stopped program to end before it lets the session go. */
const unloadWaitMilliseconds = 3000;

const keyOf = (path: string, index: number) => `${path}\u0000${index}`;

const isInside = (path: string, folder: string) => path === folder || path.startsWith(`${folder}/`);

interface Slot {
	session: BlockSession;
	/** Changes when the note is renamed. */
	path: string;
	index: number;
	/** How many bars show this block. A rename moves the slot, so the count stays right. */
	holds: number;
	/** True while a stop asked for a closed note has not come back. */
	stopping: boolean;
	/** Counts the runs started. */
	runs: number;
	/** The save of the latest run, until it has happened. */
	saving?: Promise<void>;
	/** The run that has a completion watcher. One watcher per run, however often stops are tried. */
	watching?: number;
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
		const shared = this.dependencies.shared;
		let own: Slot | undefined;
		const session = new BlockSession({
			start: (request, listeners) =>
				own && shared?.accepts(request.entry.key, request.code)
					? shared.start(
							{ note: own.path, blockId: `block-${own.index}` },
							request,
							listeners,
						)
					: this.dependencies.start(request, listeners),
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
				...(saved.entry.outcome === undefined ? {} : { outcome: saved.entry.outcome }),
				durationMs: saved.entry.durationMs,
			});
		}
		own = { session, path, holds: 0, runs: 0, index, stopping: false };
		this.slots.set(keyOf(path, index), own);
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
		if (session.active) return { kind: 'started' };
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
		const saving: Promise<void> = session.settled().then(() => {
			try {
				this.saveResult(session, code);
			} finally {
				if (slot?.saving === saving) slot.saving = undefined;
			}
		});
		if (slot) slot.saving = saving;
		return { kind: 'started' };
	}

	/**
	 * Runs a block and waits until its run has ended and been recorded. `not-run` means that it did
	 * not start (unknown language, or it already runs) or that it was stopped.
	 */
	async runAndWait(
		path: string,
		index: number,
		language: string,
		code: string,
	): Promise<'ok' | 'failed' | 'not-run'> {
		const session = this.sessionFor(path, index, code);
		if (session.active) return 'not-run';
		if (this.run(path, index, language, code).kind !== 'started') return 'not-run';
		await session.settled();
		const { state } = session;
		if (state.kind === 'finished') return state.exitCode === 0 ? 'ok' : 'failed';
		return state.kind === 'failed' ? 'failed' : 'not-run';
	}

	clear(path: string, index: number): void {
		const slot = this.slots.get(keyOf(path, index));
		if (slot?.session.active) return;
		slot?.session.clear();
		this.dependencies.store.forget(path, index);
		this.dependencies.persist();
	}

	/** Handles a renamed note or folder. */
	rename(oldPath: string, newPath: string): void {
		// A session cannot move to another path, so the blocks of the note start a new one.
		this.dependencies.shared?.endSessionsInside(oldPath);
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
		this.dependencies.shared?.endSessionsInside(path);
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
			if (!session.active) {
				this.letGoAfterSave(slot);
				continue;
			}
			if (!stopRunning) continue;
			const run = slot.runs;
			// One watcher per run, so failed stops that are retried do not pile up handlers.
			// Taken before stopping, so a later run of the same block is not waited for.
			if (slot.watching !== run) {
				slot.watching = run;
				const done = () => {
					if (slot.runs === run) this.letGoAfterSave(slot);
				};
				void session.settled().then(done, done);
			}
			// One stop at a time. A stop that came back without ending the run can be tried again.
			if (slot.stopping) continue;
			slot.stopping = true;
			const attempted = () => {
				slot.stopping = false;
			};
			session.stop().then(attempted, attempted);
		}
		if (stopRunning) this.dependencies.shared?.endIdleSessionsOutside(openPaths);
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

	/** Waits for the save of the run that just ended, then checks again before letting go. */
	private letGoAfterSave(slot: Slot): void {
		const { saving } = slot;
		if (!saving) {
			this.letGo(slot);
			return;
		}
		const run = slot.runs;
		const again = () => {
			if (slot.runs === run) this.letGo(slot);
		};
		void saving.then(again, again);
	}

	/** Disposes a settled session that no bar shows. Saved output brings it back. */
	private letGo(slot: Slot): void {
		const key = keyOf(slot.path, slot.index);
		if (this.slots.get(key) !== slot || slot.holds > 0) return;
		// The note may have been opened again while the stopped run was being saved.
		if (this.dependencies.openPaths().has(slot.path)) return;
		if (slot.session.active) return;
		slot.session.dispose();
		this.slots.delete(key);
	}

	/**
	 * Saves what running programs printed so far, as stopped runs, for an unload that cannot
	 * wait. A run that ended but is not saved yet is saved with its real result.
	 */
	snapshotRunning(): boolean {
		let stored = false;
		for (const slot of this.slots.values()) {
			const code = slot.runCode;
			const { state } = slot.session;
			if (code === undefined) continue;
			if (state.kind === 'running') {
				this.dependencies.store.save(slot.path, slot.index, {
					codeHash: hashCode(code),
					exitCode: null,
					durationMs: this.dependencies.scheduler.now() - state.startedAt,
					savedAt: this.dependencies.now(),
					lines: slot.session.log.lines(),
				});
				stored = true;
			} else if (slot.saving && this.storeResult(slot, code)) {
				// A block that waits for its turn has no result yet, so there is nothing to keep.
				stored = true;
			}
		}
		return stored;
	}

	/** Stops one block if it has a session. Never creates one. */
	stop(path: string, index: number): void {
		this.slots
			.get(keyOf(path, index))
			?.session.stop()
			.catch(() => undefined);
	}

	/** Asks the block to stop and keep its variables. Only blocks that run in a session can be interrupted. */
	interrupt(path: string, index: number): void {
		this.slots.get(keyOf(path, index))?.session.interrupt();
	}

	canInterrupt(path: string, index: number): boolean {
		return this.slots.get(keyOf(path, index))?.session.canInterrupt ?? false;
	}

	/** Stops every running program but keeps the sessions and their output. */
	stopAll(): void {
		for (const slot of this.slots.values()) {
			if (slot.session.active) slot.session.stop().catch(() => undefined);
		}
	}

	runningCount(): number {
		return [...this.slots.values()].filter((slot) => slot.session.active).length;
	}

	/**
	 * Stops everything. Each slot stays until its stopped run has been saved, but never longer
	 * than a short wait, so a program that survives its kill cannot hold up the others.
	 */
	async disposeAll(): Promise<void> {
		const slots = [...this.slots.values()];
		await Promise.allSettled(slots.map((slot) => this.stopAndDispose(slot)));
		this.slots.clear();
	}

	private async stopAndDispose(slot: Slot): Promise<void> {
		const { session } = slot;
		try {
			if (!session.active) return;
			let timer: unknown;
			const timeout = new Promise<void>((resolve) => {
				timer = this.dependencies.scheduler.setTimer(resolve, unloadWaitMilliseconds);
			});
			try {
				await Promise.race([session.stop().then(() => session.settled()), timeout]);
			} finally {
				this.dependencies.scheduler.clearTimer(timer);
			}
		} finally {
			session.dispose();
		}
	}

	private saveResult(session: BlockSession, code: string): void {
		const slot = [...this.slots.values()].find((candidate) => candidate.session === session);
		if (slot && this.storeResult(slot, code)) this.dependencies.persist();
	}

	/** Puts the result of an ended run in the store. False when the run has not ended. */
	private storeResult(slot: Slot, code: string): boolean {
		const { session } = slot;
		const { state } = session;
		if (
			state.kind !== 'finished' &&
			state.kind !== 'failed' &&
			state.kind !== 'stopped' &&
			state.kind !== 'interrupted'
		)
			return false;
		const outcome =
			state.kind === 'interrupted'
				? 'interrupted'
				: state.kind === 'failed' && state.exitCode === null && state.signal === null
					? 'failed'
					: undefined;
		this.dependencies.store.save(slot.path, slot.index, {
			codeHash: hashCode(code),
			exitCode:
				state.kind === 'stopped' || state.kind === 'interrupted' ? null : state.exitCode,
			...(state.kind === 'failed' && state.signal ? { signal: state.signal } : {}),
			...(outcome === undefined ? {} : { outcome }),
			durationMs: state.durationMs,
			savedAt: this.dependencies.now(),
			lines: session.log.lines(),
		});
		return true;
	}
}
