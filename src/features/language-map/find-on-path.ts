export interface FindOnPathOptions {
	pathVariable: string;
	platform: NodeJS.Platform;
	/** Windows only: the PATHEXT list, like `.COM;.EXE`. */
	pathExtensions?: string;
	isFile(path: string): boolean;
}

/** Looks for a program the way a shell would, without running anything. */
export function findOnPath(program: string, options: FindOnPathOptions): string | null {
	if (program === '') return null;
	const windows = options.platform === 'win32';
	const separator = windows ? ';' : ':';
	const folderSeparator = windows ? '\\' : '/';
	const windowsExtensions = (options.pathExtensions ?? '.COM;.EXE;.BAT;.CMD')
		.split(';')
		.filter((extension) => extension !== '');
	const hasExtension = windowsExtensions.some((extension) =>
		program.toLowerCase().endsWith(extension.toLowerCase()),
	);
	const extensions = windows ? (hasExtension ? [''] : windowsExtensions) : [''];
	const hasFolder = program.includes('/') || (windows && program.includes('\\'));
	const folders = hasFolder
		? ['']
		: options.pathVariable.split(separator).filter((folder) => folder !== '');
	for (const folder of folders) {
		for (const extension of extensions) {
			const candidate = hasFolder
				? program + extension
				: `${folder}${folderSeparator}${program}${extension}`;
			if (options.isFile(candidate)) return candidate;
		}
	}
	return null;
}
