import { tmpdir } from 'node:os';
import { javaHelperSources } from 'tinker-java-helper';
import {
	createEngineHost,
	longestRequestTimeoutMs,
	type EngineHost,
	type EngineTimers,
} from '../lsp';
import { startJavaHelper, type SpawnProgram } from './start-helper';

const idleMilliseconds = 10 * 60 * 1000;
const crashWindowMilliseconds = 60 * 1000;

export interface JavaEngineHostOptions {
	/** The full path of `java`, from the Java check. */
	java: string;
	tempRoot?: string;
	sources?: Readonly<Record<string, string>>;
	spawn?: SpawnProgram;
	timers?: EngineTimers;
	now?: () => number;
}

/**
 * The Java helper, started on first use and stopped after ten idle minutes. It is restarted once
 * after a crash. A second crash within a minute makes use() reject with EngineUnavailableError,
 * and callers then use words from the note.
 */
export function createJavaEngineHost(options: JavaEngineHostOptions): EngineHost {
	return createEngineHost({
		start: () =>
			startJavaHelper({
				java: options.java,
				sources: options.sources ?? javaHelperSources,
				tempRoot: options.tempRoot ?? tmpdir(),
				spawn: options.spawn,
			}),
		idleMs: idleMilliseconds,
		requestTimeoutMs: longestRequestTimeoutMs,
		crashLimit: { crashes: 2, withinMs: crashWindowMilliseconds },
		timers: options.timers,
		now: options.now,
	});
}
