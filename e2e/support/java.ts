import { spawnSync } from 'node:child_process';

const javaMajor = () => {
	const probe = spawnSync('java', ['-version'], { encoding: 'utf8' });
	if (probe.status !== 0) return 0;
	const version = /version "(?:1\.)?(\d+)/.exec(probe.stderr);
	return version ? Number(version[1]) : 0;
};

/**
 * Flows that run Java source files need a JDK of version 11 or newer. Without one on the machine
 * they are skipped. In CI they always run, so a missing or broken JDK fails the build.
 */
export const hasJava = process.env['CI'] !== undefined || javaMajor() >= 11;
