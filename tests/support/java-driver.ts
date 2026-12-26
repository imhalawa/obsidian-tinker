import { join } from 'node:path';
import { startDriverProcess, type SessionDriver } from './driver-process';

export const javaDriverPath = join(
	import.meta.dirname,
	'..',
	'..',
	'src',
	'features',
	'session',
	'drivers',
	'TinkerShell.java',
);

/** A real Java process running the driver. */
export type JavaDriver = SessionDriver;

/** The `java` command found on the path, on every platform. Java 11 or newer, with a JDK. */
export const javaCommand = 'java';

export function startJavaDriver(sourcePath: string = javaDriverPath): JavaDriver {
	return startDriverProcess(javaCommand, [sourcePath]);
}
