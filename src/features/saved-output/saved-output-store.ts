import type { LogLine, LogStream } from '../output-log';

export interface SavedEntry {
	codeHash: string;
	exitCode: number | null;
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
const streams: readonly string[] = ['stdout', 'stderr', 'input'];

const sizeOf = (lines: readonly LogLine[]) =>
	lines.reduce((total, line) => total + Buffer.byteLength(line.text) + 1, 0);

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseLine(value: unknown): LogLine | null {
	if (!isRecord(value)) return null;
	const { stream, text } = value;
	if (typeof stream !== 'string' || !streams.includes(stream) || typeof text !== 'string')
		return null;
	return { stream: stream as LogStream, text };
}

function parseEntry(value: unknown): SavedEntry | null {
	if (!isRecord(value)) return null;
	const { codeHash, exitCode, durationMs, savedAt, lines } = value;
	if (
		typeof codeHash !== 'string' ||
		typeof durationMs !== 'number' ||
		typeof savedAt !== 'number'
	)
		return null;
	if (exitCode !== null && typeof exitCode !== 'number') return null;
	if (!Array.isArray(lines)) return null;
	const parsed = lines.map(parseLine);
	if (parsed.some((line) => line === null)) return null;
	return { codeHash, exitCode, durationMs, savedAt, lines: parsed as LogLine[] };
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
			for (const [number, value] of Object.entries(blocks)) {
				const entry = parseEntry(value);
				if (entry) store.set(path, Number(number), entry);
			}
		}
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
		return entry ? { entry, olderCode: entry.codeHash !== currentHash } : null;
	}

	save(path: string, blockNumber: number, entry: SavedEntry): void {
		this.set(path, blockNumber, { ...entry, lines: this.tail(entry.lines) });
		this.enforceTotalLimit();
	}

	forget(path: string, blockNumber: number): void {
		this.notes.get(path)?.delete(blockNumber);
		if (this.notes.get(path)?.size === 0) this.notes.delete(path);
	}

	rename(oldPath: string, newPath: string): void {
		const blocks = this.notes.get(oldPath);
		if (!blocks) return;
		this.notes.delete(oldPath);
		this.notes.set(newPath, blocks);
	}

	removeNote(path: string): void {
		this.notes.delete(path);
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

	private tail(lines: readonly LogLine[]): LogLine[] {
		const kept: LogLine[] = [];
		let bytes = 0;
		for (let index = lines.length - 1; index >= 0; index--) {
			const line = lines[index];
			if (!line) continue;
			bytes += Buffer.byteLength(line.text) + 1;
			if (bytes > this.limits.maxBytesPerBlock) break;
			kept.unshift(line);
		}
		return kept;
	}

	private enforceTotalLimit(): void {
		const all = [...this.notes].flatMap(([path, blocks]) =>
			[...blocks].map(([number, entry]) => ({ path, number, entry })),
		);
		let total = all.reduce((sum, item) => sum + sizeOf(item.entry.lines), 0);
		for (const item of all.sort((a, b) => a.entry.savedAt - b.entry.savedAt)) {
			if (total <= this.limits.maxBytesTotal) return;
			total -= sizeOf(item.entry.lines);
			this.forget(item.path, item.number);
		}
	}
}
