import type { Scheduler } from '../block-session';
import { findLanguage, splitCommand, type LanguageEntry } from '../language-map';
import { createSessionQueue, type QueueState, type SessionQueue } from './session-queue';
import { sessionLanguageOf, type SessionLanguage } from './session-language';
import { findProblem, hostChecks, type RequirementChecks } from './session-requirements';
import { startSessionProcess } from './session-process';
import { SessionStartError, type DriverSession, type SessionNotice } from './session-types';

export type EndReason = 'idle' | 'stopped' | 'restarted' | 'died';

export interface ManagerListener {
	onSessionEnded(note: string, language: SessionLanguage, reason: EndReason): void;
	onNotice(note: string, language: SessionLanguage, notice: SessionNotice): void;
	onQueueStateChange(
		note: string,
		language: SessionLanguage,
		blockId: string,
		state: QueueState,
	): void;
}

export interface SessionManagerOptions {
	/** The language map, read when a session starts. A note never reaches it. */
	languages(): readonly LanguageEntry[];
	workingDirectory(note: string): string;
	scheduler: Scheduler;
	listener?: ManagerListener;
	/** Where the driver files go. Defaults to the system temp folder. */
	tempRoot?: string;
	/** How long an unused session stays. Defaults to 30 minutes. */
	idleMilliseconds?: number;
	/** The Java and Python checks. Tests replace them. */
	checks?: Partial<RequirementChecks>;
}

export interface ManagedSession {
	readonly note: string;
	readonly language: SessionLanguage;
	readonly session: DriverSession;
	readonly queue: SessionQueue;
}

export interface SessionManager {
	/** The session of a note and language. Starts it the first time. Rejects with a `SessionStartError`. */
	sessionFor(note: string, languageKey: string): Promise<ManagedSession>;
	/** Ends the session, with its variables, and starts a new one. */
	restart(note: string, languageKey: string): Promise<ManagedSession>;
	/** Ends the session of one language of a note, with its variables. Does nothing when there is none. */
	stopSession(note: string, languageKey: string): Promise<void>;
	stopNote(note: string): Promise<void>;
	/** Ends every session that has no block running or waiting and whose note is not in `open`. */
	stopIdleOutside(open: ReadonlySet<string>): Promise<void>;
	stopAll(): Promise<void>;
	/**
	 * A block that waits for a session to start gave up. When no block waits for it any more, the
	 * driver that is starting is killed and the start fails. Does nothing when no session is starting.
	 */
	cancelStart(note: string, languageKey: string): void;
	/** Every session that runs now, and every one that is starting. */
	sessions(): { note: string; language: SessionLanguage }[];
}

const thirtyMinutes = 30 * 60 * 1000;

interface Slot {
	readonly managed: ManagedSession;
	endReason: EndReason | undefined;
	idleTimer: unknown;
	/** Resolves when the session is gone and the manager has forgotten it. */
	readonly gone: Promise<void>;
}

interface Starting {
	readonly note: string;
	readonly language: SessionLanguage;
	readonly promise: Promise<ManagedSession>;
	/** True when a block that waited for this session gave up. */
	cancelled: boolean;
	/** Blocks that wait for this session and have not given up. */
	waiting: number;
	/** Kills the driver that is starting. Used when no block waits for it any more. */
	readonly abort: AbortController;
}

const noListener: ManagerListener = {
	onSessionEnded: () => undefined,
	onNotice: () => undefined,
	onQueueStateChange: () => undefined,
};

const keyOf = (note: string, language: SessionLanguage) => `${note}\u0000${language}`;

const fileToken = '{file}';

const stoppedWhileStarting = () =>
	new SessionStartError('other', 'The session was stopped while starting.');

/**
 * The program is the first word of the command. The words after it, without `{file}`, go before the
 * driver file. Text of a block never reaches them.
 */
function splitInvocation(command: string): { program: string; leadingArguments: string[] } {
	try {
		const [program = '', ...rest] = splitCommand(command);
		return { program, leadingArguments: rest.filter((word) => word !== fileToken) };
	} catch {
		return { program: '', leadingArguments: [] };
	}
}

/**
 * One session per note and language, made when first needed. The program, its arguments and
 * its environment come from the language map. Nothing in a note reaches them.
 */
export function createSessionManager(options: SessionManagerOptions): SessionManager {
	const listener = options.listener ?? noListener;
	const checks: RequirementChecks = {
		checkJava: options.checks?.checkJava ?? hostChecks.checkJava,
		checkPython: options.checks?.checkPython ?? hostChecks.checkPython,
	};
	const { scheduler } = options;
	const slots = new Map<string, Slot>();
	const starting = new Map<string, Starting>();
	const checked = new Set<string>();

	function unsupported(languageKey: string): SessionStartError {
		return new SessionStartError(
			'unsupported',
			`Blocks in ${languageKey} do not share a session.`,
		);
	}

	async function requireUsable(language: SessionLanguage, command: string): Promise<void> {
		const key = `${language}\u0000${command}`;
		if (checked.has(key)) return;
		const problem = await findProblem(language, command, checks);
		if (problem !== null) throw new SessionStartError('requirements', problem);
		// Only a pass is remembered, so installing the program helps without a restart.
		checked.add(key);
	}

	function armIdleTimer(slot: Slot): void {
		scheduler.clearTimer(slot.idleTimer);
		slot.idleTimer = scheduler.setTimer(
			() => void end(slot, 'idle'),
			options.idleMilliseconds ?? thirtyMinutes,
		);
	}

	async function end(slot: Slot, reason: EndReason): Promise<void> {
		slot.endReason ??= reason;
		scheduler.clearTimer(slot.idleTimer);
		await slot.managed.queue.stop();
		await slot.gone;
	}

	async function create(
		note: string,
		language: SessionLanguage,
		entry: LanguageEntry,
		signal: AbortSignal,
	): Promise<ManagedSession> {
		await requireUsable(language, entry.command);
		if (signal.aborted) throw stoppedWhileStarting();
		const session = await startSessionProcess({
			language,
			...splitInvocation(entry.command),
			env: entry.env,
			workingDirectory: options.workingDirectory(note),
			tempRoot: options.tempRoot,
			scheduler,
			signal,
			listener: { onNotice: (notice) => listener.onNotice(note, language, notice) },
		});
		let slot: Slot | undefined;
		const queue = createSessionQueue(session, {
			onStateChange: (id, state) => {
				if (slot !== undefined) {
					if (state === 'running') scheduler.clearTimer(slot.idleTimer);
					else if (state !== 'waiting' && !queue.busy()) armIdleTimer(slot);
				}
				listener.onQueueStateChange(note, language, id, state);
			},
		});
		const managed: ManagedSession = { note, language, session, queue };
		const created: Slot = {
			managed,
			endReason: undefined,
			idleTimer: undefined,
			gone: session.ended.then(() => {
				scheduler.clearTimer(created.idleTimer);
				if (slots.get(keyOf(note, language)) === created)
					slots.delete(keyOf(note, language));
				listener.onSessionEnded(note, language, created.endReason ?? 'died');
			}),
		};
		slot = created;
		slots.set(keyOf(note, language), created);
		armIdleTimer(created);
		return managed;
	}

	function sessionFor(note: string, languageKey: string): Promise<ManagedSession> {
		const language = sessionLanguageOf(languageKey);
		const entry = findLanguage(options.languages(), languageKey);
		if (language === undefined || entry === undefined)
			return Promise.reject(unsupported(languageKey));
		const key = keyOf(note, language);
		const existing = slots.get(key);
		// A session that is ending is no use: wait until it is gone, then start a new one.
		if (existing !== undefined && existing.endReason !== undefined)
			return existing.gone.then(() => sessionFor(note, languageKey));
		if (existing !== undefined) return Promise.resolve(existing.managed);
		const pending = starting.get(key);
		// A start that was given up on is being killed. A block that comes now needs a new one.
		if (pending?.abort.signal.aborted)
			return pending.promise.catch(() => undefined).then(() => sessionFor(note, languageKey));
		if (pending !== undefined) {
			pending.waiting += 1;
			return pending.promise;
		}
		const abort = new AbortController();
		const entryStarting: Starting = {
			note,
			language,
			cancelled: false,
			waiting: 1,
			abort,
			promise: create(note, language, entry, abort.signal)
				.then((managed) => {
					// A block that waited gave up. Unless another block took the session, it is no use.
					const slot = slots.get(key);
					if (
						entryStarting.cancelled &&
						slot?.managed === managed &&
						!managed.queue.busy()
					)
						end(slot, 'stopped').catch(() => undefined);
					return managed;
				})
				.finally(() => {
					if (starting.get(key) === entryStarting) starting.delete(key);
				}),
		};
		starting.set(key, entryStarting);
		return entryStarting.promise;
	}

	async function restart(note: string, languageKey: string): Promise<ManagedSession> {
		const language = sessionLanguageOf(languageKey);
		if (language === undefined) throw unsupported(languageKey);
		const key = keyOf(note, language);
		await starting.get(key)?.promise.catch(() => undefined);
		const old = slots.get(key);
		if (old !== undefined) await end(old, 'restarted');
		return sessionFor(note, languageKey);
	}

	async function endWhere(matches: (slot: Slot) => boolean): Promise<void> {
		// Marked at once, so a block that comes meanwhile gets a new session.
		const now = [...slots.values()].filter(matches);
		for (const slot of now) slot.endReason ??= 'stopped';
		// Ended before anything is awaited: an unload cannot count on a later turn.
		const ending = now.map((slot) => end(slot, 'stopped'));
		await Promise.allSettled([...starting.values()].map((pending) => pending.promise));
		const later = [...slots.values()].filter((slot) => matches(slot) && !now.includes(slot));
		await Promise.all([...ending, ...later.map((slot) => end(slot, 'stopped'))]);
	}

	return {
		sessionFor,
		restart,
		stopSession(note, languageKey) {
			const language = sessionLanguageOf(languageKey);
			return endWhere(
				(slot) => slot.managed.note === note && slot.managed.language === language,
			);
		},
		stopNote: (note) => endWhere((slot) => slot.managed.note === note),
		stopAll: () => endWhere(() => true),
		async stopIdleOutside(open) {
			// Only the sessions that exist now. One that starts meanwhile is for a block about to run.
			const idle = [...slots.values()].filter(
				(slot) =>
					slot.endReason === undefined &&
					!open.has(slot.managed.note) &&
					!slot.managed.queue.busy(),
			);
			for (const slot of idle) slot.endReason ??= 'stopped';
			await Promise.all(idle.map((slot) => end(slot, 'stopped')));
		},
		cancelStart(note, languageKey) {
			const language = sessionLanguageOf(languageKey);
			const pending =
				language === undefined ? undefined : starting.get(keyOf(note, language));
			if (!pending) return;
			pending.waiting -= 1;
			// Another block still waits for this session, so it is theirs now.
			if (pending.waiting > 0) return;
			pending.cancelled = true;
			// Nobody waits for it: it would only be ended once up, so it is not let up at all.
			pending.abort.abort();
		},
		sessions: () => [
			...[...slots.values()].map(({ managed }) => ({
				note: managed.note,
				language: managed.language,
			})),
			...[...starting.values()]
				.filter(({ note, language }) => !slots.has(keyOf(note, language)))
				.map(({ note, language }) => ({ note, language })),
		],
	};
}
