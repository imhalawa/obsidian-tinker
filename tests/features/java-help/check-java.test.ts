import { beforeEach, describe, expect, it } from 'vitest';
import {
	checkJava,
	clearJavaCheckCache,
	type JavaCheckOptions,
} from '../../../src/features/java-help';

const modules = 'java.base@25\njdk.compiler@25\njdk.jshell@25\n';

function fakeExec(versionText: string, moduleText: string | Error = modules) {
	const calls: { program: string; args: string[] }[] = [];
	const exec = (program: string, args: string[]) => {
		calls.push({ program, args });
		if (args[0] === '-version') return Promise.resolve(versionText);
		if (moduleText instanceof Error) return Promise.reject(moduleText);
		return Promise.resolve(moduleText);
	};
	return { exec, calls };
}

const found = (program: string) => `/usr/bin/${program}`;
const stat = () => Promise.resolve({ size: 1, mtimeMs: 1 });

function options(overrides: Partial<JavaCheckOptions> & Pick<JavaCheckOptions, 'exec'>) {
	return {
		command: 'java {file}',
		minimum: 25,
		findProgram: found,
		stat,
		platform: 'linux',
		...overrides,
	} satisfies JavaCheckOptions;
}

beforeEach(() => {
	clearJavaCheckCache();
});

describe('checkJava', () => {
	it('is ok for a full JDK', async () => {
		const { exec } = fakeExec('openjdk version "25.0.1" 2026-01-20');
		expect(await checkJava(options({ exec }))).toEqual({
			status: 'ok',
			path: '/usr/bin/java',
			major: 25,
		});
	});

	it('is missing when the program is not on PATH, and names the command', async () => {
		const { exec, calls } = fakeExec('');
		const result = await checkJava(options({ exec, findProgram: () => null }));
		expect(result).toEqual({ status: 'missing', command: 'java {file}' });
		expect(calls).toEqual([]);
	});

	it('is unknown when the program cannot be run, and does not cache that', async () => {
		const failing = await checkJava(
			options({ exec: () => Promise.reject(new Error('spawn failed')) }),
		);
		expect(failing).toEqual({
			status: 'unknown',
			command: 'java {file}',
			path: '/usr/bin/java',
		});
		const { exec } = fakeExec('openjdk version "25.0.1"');
		expect((await checkJava(options({ exec }))).status).toBe('ok');
	});

	it('is unknown when the version text has no version', async () => {
		const { exec } = fakeExec('garbage');
		expect((await checkJava(options({ exec }))).status).toBe('unknown');
	});

	it('is missing when the command is empty or has an unclosed quote', async () => {
		const { exec } = fakeExec('openjdk version "25"');
		for (const command of ['', '"java {file}']) {
			expect(await checkJava(options({ exec, command }))).toEqual({
				status: 'missing',
				command,
			});
		}
	});

	it('is too old below the minimum', async () => {
		const { exec, calls } = fakeExec('openjdk version "21.0.3" 2024-04-16');
		const result = await checkJava(options({ exec, command: 'java' }));
		expect(result).toEqual({ status: 'tooOld', major: 21 });
		expect(calls.map((call) => call.args)).toEqual([['-version'], ['--list-modules']]);
	});

	it('reports a Java 8 as too old without asking for modules', async () => {
		const { exec, calls } = fakeExec('java version "1.8.0_402"');
		const result = await checkJava(options({ exec }));
		expect(result).toEqual({ status: 'tooOld', major: 8 });
		expect(calls.map((call) => call.args)).toEqual([['-version']]);
	});

	it('is unknown, not cached, when the module list fails on a modern Java', async () => {
		const failing = fakeExec('openjdk version "25.0.1"', new Error('boom'));
		expect(await checkJava(options({ exec: failing.exec }))).toEqual({
			status: 'unknown',
			command: 'java {file}',
			path: '/usr/bin/java',
		});
		const { exec } = fakeExec('openjdk version "25.0.1"');
		expect((await checkJava(options({ exec }))).status).toBe('ok');
	});

	it('has no compiler for a runtime without jdk.compiler', async () => {
		const { exec } = fakeExec('openjdk version "25.0.1"', 'java.base@25\n');
		expect(await checkJava(options({ exec }))).toEqual({ status: 'noCompiler' });
	});

	it('ignores JAVA_TOOL_OPTIONS notices', async () => {
		const { exec } = fakeExec(
			'Picked up JAVA_TOOL_OPTIONS: -Xmx1g\nopenjdk version "26" 2026-03-17',
		);
		expect(await checkJava(options({ exec }))).toMatchObject({ status: 'ok', major: 26 });
	});

	it('runs the full path of a Windows java.exe and finds it from the first word', async () => {
		const { exec, calls } = fakeExec('openjdk version "25.0.1"');
		const path = 'C:\\Java\\bin\\java.exe';
		const searched: string[] = [];
		const result = await checkJava(
			options({
				exec,
				command: '"java" {file}',
				platform: 'win32',
				findProgram: (program) => {
					searched.push(program);
					return path;
				},
			}),
		);
		expect(searched).toEqual(['java']);
		expect(calls[0]?.program).toBe(path);
		expect(result).toEqual({ status: 'ok', path, major: 25 });
	});

	it('looks up a quoted Windows path with spaces by its whole path', async () => {
		const { exec } = fakeExec('openjdk version "25.0.1"');
		const path = 'C:\\Program Files\\Java\\bin\\java.exe';
		const searched: string[] = [];
		const result = await checkJava(
			options({
				exec,
				command: `"${path}" {file}`,
				platform: 'win32',
				findProgram: (program) => {
					searched.push(program);
					return program;
				},
			}),
		);
		expect(searched).toEqual([path]);
		expect(result).toEqual({ status: 'ok', path, major: 25 });
	});

	it.each(['C:\\Java\\bin\\java.cmd', 'C:\\Java\\bin\\JAVA.BAT'])(
		'cannot start the script %s on Windows and never runs it',
		async (path) => {
			const { exec, calls } = fakeExec('openjdk version "25.0.1"');
			const result = await checkJava(
				options({ exec, platform: 'win32', findProgram: () => path }),
			);
			expect(result).toEqual({
				status: 'cannotStart',
				command: 'java {file}',
				path,
				message: `Tinker cannot start ${path} because it is a script. Point the Java command at java.exe.`,
			});
			expect(calls).toEqual([]);
		},
	);

	it('runs a .cmd path on other systems', async () => {
		const { exec } = fakeExec('openjdk version "25.0.1"');
		const result = await checkJava(options({ exec, findProgram: () => '/opt/java.cmd' }));
		expect(result.status).toBe('ok');
	});

	it('asks a path only once until the cache is cleared', async () => {
		const { exec, calls } = fakeExec('openjdk version "25.0.1"');
		await checkJava(options({ exec }));
		await checkJava(options({ exec }));
		expect(calls).toHaveLength(2);
		clearJavaCheckCache();
		await checkJava(options({ exec }));
		expect(calls).toHaveLength(4);
	});

	it('asks again when the file size or modified time changed', async () => {
		const { exec, calls } = fakeExec('openjdk version "25.0.1"');
		await checkJava(options({ exec }));
		await checkJava(options({ exec, stat: () => Promise.resolve({ size: 2, mtimeMs: 1 }) }));
		await checkJava(options({ exec, stat: () => Promise.resolve({ size: 2, mtimeMs: 9 }) }));
		expect(calls).toHaveLength(6);
	});

	it('does not cache when the file cannot be inspected', async () => {
		const { exec, calls } = fakeExec('openjdk version "25.0.1"');
		const noStat = () => Promise.resolve(null);
		await checkJava(options({ exec, stat: noStat }));
		await checkJava(options({ exec, stat: noStat }));
		expect(calls).toHaveLength(4);
	});

	it('shares one run between concurrent checks', async () => {
		const { exec, calls } = fakeExec('openjdk version "25.0.1"');
		const results = await Promise.all([
			checkJava(options({ exec })),
			checkJava(options({ exec })),
			checkJava(options({ exec })),
		]);
		expect(calls).toHaveLength(2);
		expect(results.map((result) => result.status)).toEqual(['ok', 'ok', 'ok']);
	});

	it('applies a different minimum to cached facts', async () => {
		const { exec } = fakeExec('openjdk version "25.0.1"');
		expect((await checkJava(options({ exec, minimum: 25 }))).status).toBe('ok');
		expect(await checkJava(options({ exec, minimum: 26 }))).toEqual({
			status: 'tooOld',
			major: 25,
		});
	});
});
