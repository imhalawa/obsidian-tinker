import type { LogLine, LogStream } from '../output-log';

export interface SavedEntry {
	codeHash: string;
	exitCode: number | null;
	/** The signal that ended the program, when it did not exit by itself. */
	signal?: string;
	durationMs: number;
	savedAt: number;
	lines: LogLine[];
}

export interface SavedData {
	version: 1;
	notes: Record<string, Record<string, SavedEntry>>;
}

export interface SavedOutputLimits {
	maxBytesPerBlock: number;
	maxBytesTotal: number;
}

const defaultLimits: SavedOutputLimits = {
	maxBytesPerBlock: 64 * 1024,
	maxBytesTotal: 5 * 1024 * 1024,
};

/** Bytes an entry takes in the data file, which is what the limits are about. */
const entrySize = (entry: SavedEntry): number => Buffer.byteLength(JSON.stringify(entry));
const lineSize = (line: LogLine): number => Buffer.byteLength(JSON.stringify(line)) + 1;

function isStream(value: unknown): value is LogStream {
	return value === 'stdout' || value === 'stderr' || value === 'input';
}

/** The last characters of a text that fit in `maxBytes` once written as JSON. */
function lastCharactersThatFit(line: LogLine, maxBytes: number): LogLine {
	let text = line.text;
	while (text !== '' && lineSize({ stream: line.stream, text }) > maxBytes) text = text.slice(1);
	return { stream: line.stream, text };
}

/** Block numbers are whole numbers written the usual way: "0", "1", "12". */
function parseBlockNumber(key: string): number | null {
	const number = Number(key);
	return Number.isInteger(number) && number >= 0 && String(number) === key ? number : null;
}

const isInside = (path: string, folder: string): boolean =>
	path === folder || path.startsWith(`${folder}/`);

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseLine(value: unknown): LogLine | null {
	if (!isRecord(value)) return null;
	const { stream, text } = value;
	if (!isStream(stream) || typeof text !== 'string') return null;
	return { stream, text };
}

function parseEntry(value: unknown): SavedEntry | null {
	if (!isRecord(value)) return null;
	const { codeHash, exitCode, signal, durationMs, savedAt, lines } = value;
	if (
		typeof codeHash !== 'string' ||
		typeof durationMs !== 'number' ||
		typeof savedAt !== 'number'
	)
		return null;
	if (exitCode !== null && typeof exitCode !== 'number') return null;
	if (signal !== undefined && typeof signal !== 'string') return null;
	if (!Array.isArray(lines)) return null;
	const parsed: LogLine[] = [];
	for (const value of lines) {
		const line = parseLine(value);
		if (line === null) return null;
		parsed.push(line);
	}
	return {
		codeHash,
		exitCode,
		...(signal === undefined ? {} : { signal }),
		durationMs,
		savedAt,
		lines: parsed,
	};
}

/** What each block printed last time, kept by note path and block number. Pure data, no files. */
export class SavedOutputStore {
	private notes = new Map<string, Map<number, SavedEntry>>();

	constructor(private readonly limits: SavedOutputLimits = defaultLimits) {}

	static fromData(data: unknown, limits?: SavedOutputLimits): SavedOutputStore {
		const store = new SavedOutputStore(limits);
		if (!isRecord(data) || data['version'] !== 1 || !isRecord(data['notes'])) return store;
		for (const [path, blocks] of Object.entries(data['notes'])) {
			if (!isRecord(blocks)) continue;
			for (const [key, value] of Object.entries(blocks)) {
				const number = parseBlockNumber(key);
				const entry = parseEntry(value);
				if (number !== null && entry) store.set(path, number, store.fitted(entry));
			}
		}
		store.enforceTotalLimit();
		return store;
	}

	toData(): SavedData {
		const notes: SavedData['notes'] = {};
		for (const [path, blocks] of this.notes) {
			notes[path] = Object.fromEntries(
				[...blocks].map(([number, entry]) => [String(number), entry]),
			);
		}
		return { version: 1, notes };
	}

	find(
		path: string,
		blockNumber: number,
		currentHash: string,
	): { entry: SavedEntry; olderCode: boolean } | null {
		const entry = this.notes.get(path)?.get(blockNumber);
		if (!entry) return null;
		return {
			entry: { ...entry, lines: entry.lines.map((line) => ({ ...line })) },
			olderCode: entry.codeHash !== currentHash,
		};
	}

	save(path: string, blockNumber: number, entry: SavedEntry): void {
		const saved = this.fitted(entry);
		this.set(path, blockNumber, saved);
		this.enforceTotalLimit({ path, blockNumber });
	}

	forget(path: string, blockNumber: number): void {
		this.notes.get(path)?.delete(blockNumber);
		if (this.notes.get(path)?.size === 0) this.notes.delete(path);
	}

	/** Moves the output of a note, or of every note inside a folder. Output already at the new path is replaced. */
	rename(oldPath: string, newPath: string): void {
		const moved = [...this.notes].filter(([path]) => isInside(path, oldPath));
		for (const [path] of moved) this.notes.delete(path);
		for (const [path, blocks] of moved)
			this.notes.set(newPath + path.slice(oldPath.length), blocks);
	}

	/** Paths of the notes that have saved output, for the note or folder given. */
	notePathsInside(path: string): string[] {
		return [...this.notes.keys()].filter((known) => isInside(known, path));
	}

	/** Removes the output of a note, or of every note inside a deleted folder. */
	removeNote(path: string): void {
		for (const known of [...this.notes.keys()])
			if (isInside(known, path)) this.notes.delete(known);
	}

	/** Drops saved output of blocks numbered `count` or higher, for a note that lost blocks. */
	keepBlocks(path: string, count: number): void {
		const blocks = this.notes.get(path);
		if (!blocks) return;
		for (const number of [...blocks.keys()]) if (number >= count) this.forget(path, number);
	}

	private set(path: string, blockNumber: number, entry: SavedEntry): void {
		const blocks = this.notes.get(path) ?? new Map<number, SavedEntry>();
		blocks.set(blockNumber, entry);
		this.notes.set(path, blocks);
	}

	private fitted(entry: SavedEntry): SavedEntry {
		return { ...entry, lines: this.tail(entry.lines) };
	}

	/** The last lines that fit the block limit. A last line that alone is too big is cut from the front. */
	private tail(lines: readonly LogLine[]): LogLine[] {
		const kept: LogLine[] = [];
		let bytes = 0;
		for (let index = lines.length - 1; index >= 0; index--) {
			const line = lines[index];
			if (!line) continue;
			const size = lineSize(line);
			if (bytes + size > this.limits.maxBytesPerBlock) {
				if (kept.length === 0) {
					kept.push(lastCharactersThatFit(line, this.limits.maxBytesPerBlock));
				}
				break;
			}
			bytes += size;
			kept.unshift({ ...line });
		}
		return kept;
	}

	/** Drops the oldest saved blocks until the total fits. Never drops `keep`, the one just saved. */
	private enforceTotalLimit(keep?: { path: string; blockNumber: number }): void {
		const all = [...this.notes].flatMap(([path, blocks]) =>
			[...blocks].map(([number, entry]) => ({ path, number, entry, size: entrySize(entry) })),
		);
		let total = all.reduce((sum, item) => sum + item.size, 0);
		const oldestFirst = all.sort((a, b) => a.entry.savedAt - b.entry.savedAt);
		for (const item of oldestFirst) {
			if (total <= this.limits.maxBytesTotal) return;
			if (item.path === keep?.path && item.number === keep.blockNumber) continue;
			total -= item.size;
			this.forget(item.path, item.number);
		}
	}
}
