import { writeDriverFile } from './driver-files';
import { startDriverSession } from './driver-session';
import type { DriverSessionOptions } from './driver-session';
import type { SessionLanguage } from './session-language';
import { SessionStartError, type DriverSession } from './session-types';

const labels = { python: 'Python', java: 'Java' } as const satisfies Record<
	SessionLanguage,
	string
>;

export interface SessionProcessOptions extends Pick<
	DriverSessionOptions,
	| 'workingDirectory'
	| 'env'
	| 'listener'
	| 'scheduler'
	| 'readyTimeoutMilliseconds'
	| 'interruptGraceMilliseconds'
	| 'maxBadLines'
	| 'signal'
> {
	language: SessionLanguage;
	/** The program to run, such as `python3` or `java`. It comes from the language map, never from a note. */
	program: string;
	/**
	 * Arguments that go before the driver file, such as `-3` for `py -3` or `--enable-preview` for
	 * `java`. They come from the language map too. The driver file path is always the last argument.
	 */
	leadingArguments?: readonly string[];
	/** Where the driver file goes. Defaults to the system temp folder. */
	tempRoot?: string;
}

/**
 * Starts the driver of a language: writes it to a new temp folder, runs it with the language's program
 * and waits for `ready`. The folder is removed when the session ends, or when it fails to start.
 */
export async function startSessionProcess(options: SessionProcessOptions): Promise<DriverSession> {
	const { language, program, leadingArguments = [], tempRoot, ...rest } = options;
	const file = await writeDriverFile(language, tempRoot);
	if (rest.signal?.aborted) {
		await file.remove();
		throw new SessionStartError(
			'other',
			`The ${labels[language]} session was stopped while starting.`,
		);
	}
	return startDriverSession({
		...rest,
		invocation: { program, args: [...leadingArguments, file.path] },
		label: labels[language],
		onEnded: () => file.remove(),
	});
}
