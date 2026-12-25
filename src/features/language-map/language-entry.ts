export interface LanguageEntry {
	/** The word after the fence, for example `java`. */
	key: string;
	/** What to run. `{file}` becomes the path of the file written for the run. */
	command: string;
	/** File extension without a dot. */
	extension: string;
	/** Optional language server command, used by phase 2. */
	serverCommand?: string;
	/** Extra environment variables for the run. */
	env?: Record<string, string>;
}

export interface Invocation {
	program: string;
	args: string[];
}
