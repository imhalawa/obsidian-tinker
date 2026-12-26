import type { LogLine, LogStream } from '../output-log';

export interface SavedEntry {
	codeHash: string;
	exitCode: number | null;
	/** The signal that ended the program, when it did not exit by itself. */
	signal?: string;
	/** How a run of a session ended, when there is no exit code to say it. */
	outcome?: 'failed' | 'interrupted';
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

/** Bytes one character takes inside a JSON string. */
const jsonCharacterSize = (character: string): number =>
	Buffer.byteLength(JSON.stringify(character)) - 2;

/** The last characters of a text that fit in `maxBytes` once written as JSON. Cuts between whole characters. */
function lastCharactersThatFit(line: LogLine, maxBytes: number): LogLine {
	const text = line.text;
	let bytes = lineSize({ stream: line.stream, text: '' });
	let start = text.length;
	while (start > 0) {
		const pairStart = start > 1 && isPairEnd(text, start - 1) ? start - 2 : start - 1;
		bytes += jsonCharacterSize(text.slice(pairStart, start));
		if (bytes > maxBytes) break;
		start = pairStart;
	}
	return { stream: line.stream, text: text.slice(start) };
}

function isPairEnd(text: string, index: number): boolean {
	const low = text.charCodeAt(index);
	const high = text.charCodeAt(index - 1);
	return low >= 0xdc00 && low <= 0xdfff && high >= 0xd800 && high <= 0xdbff;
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
	const { codeHash, exitCode, signal, outcome, durationMs, savedAt, lines } = value;
	if (
		typeof codeHash !== 'string' ||
		typeof durationMs !== 'number' ||
		typeof savedAt !== 'number'
	)
		return null;
	if (exitCode !== null && typeof exitCode !== 'number') return null;
	if (signal !== undefined && typeof signal !== 'string') return null;
	if (outcome !== undefined && outcome !== 'failed' && outcome !== 'interrupted') return null;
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
		...(outcome === undefined ? {} : { outcome }),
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
				const fitted = entry ? store.fitted(entry) : null;
				if (number !== null && fitted) store.set(path, number, fitted);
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
		if (saved === null) {
			// Output that would stay over the limit is not saved, and the older output
			// of the block goes too, so a block never shows output of an earlier run.
			this.forget(path, blockNumber);
			return;
		}
		this.set(path, blockNumber, saved);
		this.enforceTotalLimit(
			(keptPath, keptNumber) => keptPath === path && keptNumber === blockNumber,
		);
	}

	forget(path: string, blockNumber: number): void {
		this.notes.get(path)?.delete(blockNumber);
		if (this.notes.get(path)?.size === 0) this.notes.delete(path);
	}

	/** Moves the output of a note, or of every note inside a folder. Output already at the new path is replaced. */
	rename(oldPath: string, newPath: string): void {
		const moved = [...this.notes].filter(([path]) => isInside(path, oldPath));
		for (const [path] of moved) this.notes.delete(path);
		const movedPaths = new Set<string>();
		for (const [path, blocks] of moved) {
			const target = newPath + path.slice(oldPath.length);
			movedPaths.add(target);
			this.notes.set(target, blocks);
		}
		// Keep the moved output if possible, but the cap wins when everything moved.
		this.enforceTotalLimit((path) => movedPaths.has(path));
		this.enforceTotalLimit();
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

	/** The entry cut to the block limit, or null when its own fields alone are over the limit. */
	private fitted(entry: SavedEntry): SavedEntry | null {
		const overhead = Buffer.byteLength(JSON.stringify({ ...entry, lines: [] }));
		const budget = this.limits.maxBytesPerBlock - overhead;
		if (budget < 0) return null;
		// Every line is counted with a comma, but the last one has none.
		return { ...entry, lines: this.tail(entry.lines, budget + 1) };
	}

	/** The last lines that fit the block budget, which is the block limit without the entry's own fields. A last line that alone is too big is cut from the front. */
	private tail(lines: readonly LogLine[], budget: number): LogLine[] {
		const kept: LogLine[] = [];
		let bytes = 0;
		for (let index = lines.length - 1; index >= 0; index--) {
			const line = lines[index];
			if (!line) continue;
			const size = lineSize(line);
			if (bytes + size > budget) {
				if (kept.length > 0) break;
				const cut = lastCharactersThatFit(line, budget);
				// Not even one character fits: leave the line out and try the one before it.
				if (cut.text === '') continue;
				kept.push(cut);
				break;
			}
			bytes += size;
			kept.unshift({ ...line });
		}
		return kept;
	}

	/** Drops the oldest saved blocks until the saved json fits. Never drops a block `isProtected` accepts, such as the one just saved or just moved. */
	private enforceTotalLimit(isProtected?: (path: string, blockNumber: number) => boolean): void {
		const oldestFirst = [...this.notes]
			.flatMap(([path, blocks]) =>
				[...blocks].map(([number, entry]) => ({ path, number, entry })),
			)
			.sort((a, b) => a.entry.savedAt - b.entry.savedAt);
		let total = this.persistedSize();
		for (const item of oldestFirst) {
			if (total <= this.limits.maxBytesTotal) return;
			if (isProtected?.(item.path, item.number)) continue;
			total -= this.removalSize(item);
			this.forget(item.path, item.number);
			// The estimate ignores a few separators, so measure again before trusting it.
			if (total <= this.limits.maxBytesTotal) total = this.persistedSize();
		}
	}

	private persistedSize(): number {
		return Buffer.byteLength(JSON.stringify(this.toData()));
	}

	/** About how many bytes of the saved json go away with this block. */
	private removalSize(item: { path: string; number: number; entry: SavedEntry }): number {
		const key = Buffer.byteLength(JSON.stringify(String(item.number)));
		const alone = this.notes.get(item.path)?.size === 1;
		const note = alone ? Buffer.byteLength(JSON.stringify(item.path)) + 3 : 0;
		return entrySize(item.entry) + key + 2 + note;
	}
}
