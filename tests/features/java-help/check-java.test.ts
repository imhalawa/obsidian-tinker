import { beforeEach, describe, expect, it } from 'vitest';
import { checkJava, clearJavaCheckCache } from '../../../src/features/java-help';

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

beforeEach(() => {
	clearJavaCheckCache();
});

describe('checkJava', () => {
	it('is ok for a full JDK', async () => {
		const { exec } = fakeExec('openjdk version "25.0.1" 2026-01-20');
		const result = await checkJava({
			command: 'java {file}',
			exec,
			minimum: 25,
			findProgram: found,
		});
		expect(result).toEqual({ status: 'ok', path: '/usr/bin/java', major: 25 });
	});

	it('is missing when the program is not on PATH', async () => {
		const { exec, calls } = fakeExec('');
		const result = await checkJava({
			command: 'java {file}',
			exec,
			minimum: 25,
			findProgram: () => null,
		});
		expect(result).toEqual({ status: 'missing' });
		expect(calls).toEqual([]);
	});

	it('is missing when the program cannot be started', async () => {
		const result = await checkJava({
			command: 'java {file}',
			exec: () => Promise.reject(new Error('spawn failed')),
			minimum: 25,
			findProgram: found,
		});
		expect(result).toEqual({ status: 'missing' });
	});

	it('is missing when the command is empty or has an unclosed quote', async () => {
		const { exec } = fakeExec('openjdk version "25"');
		for (const command of ['', '"java {file}']) {
			const result = await checkJava({ command, exec, minimum: 25, findProgram: found });
			expect(result).toEqual({ status: 'missing' });
		}
	});

	it('is too old below the minimum, and asks nothing more', async () => {
		const { exec, calls } = fakeExec('openjdk version "21.0.3" 2024-04-16');
		const result = await checkJava({ command: 'java', exec, minimum: 25, findProgram: found });
		expect(result).toEqual({ status: 'tooOld', major: 21 });
		expect(calls.map((call) => call.args)).toEqual([['-version'], ['--list-modules']]);
	});

	it('reports a Java 8 without a module list as too old', async () => {
		const { exec } = fakeExec('java version "1.8.0_402"', new Error('unrecognized option'));
		const result = await checkJava({ command: 'java', exec, minimum: 25, findProgram: found });
		expect(result).toEqual({ status: 'tooOld', major: 8 });
	});

	it('has no compiler for a runtime without jdk.compiler', async () => {
		const { exec } = fakeExec('openjdk version "25.0.1"', 'java.base@25\n');
		const result = await checkJava({ command: 'java', exec, minimum: 25, findProgram: found });
		expect(result).toEqual({ status: 'noCompiler' });
	});

	it('ignores JAVA_TOOL_OPTIONS notices', async () => {
		const { exec } = fakeExec(
			'Picked up JAVA_TOOL_OPTIONS: -Xmx1g\nopenjdk version "26" 2026-03-17',
		);
		const result = await checkJava({ command: 'java', exec, minimum: 25, findProgram: found });
		expect(result).toMatchObject({ status: 'ok', major: 26 });
	});

	it('runs the full path of a Windows java.exe and finds it from the first word', async () => {
		const { exec, calls } = fakeExec('openjdk version "25.0.1"');
		const path = 'C:\\Java\\bin\\java.exe';
		const searched: string[] = [];
		const result = await checkJava({
			command: '"java" {file}',
			exec,
			minimum: 25,
			findProgram: (program) => {
				searched.push(program);
				return path;
			},
		});
		expect(searched).toEqual(['java']);
		expect(calls[0]?.program).toBe(path);
		expect(result).toEqual({ status: 'ok', path, major: 25 });
	});

	it('asks a path only once until the cache is cleared', async () => {
		const { exec, calls } = fakeExec('openjdk version "25.0.1"');
		const options = { command: 'java', exec, minimum: 25, findProgram: found };
		await checkJava(options);
		await checkJava(options);
		expect(calls).toHaveLength(2);
		clearJavaCheckCache();
		await checkJava(options);
		expect(calls).toHaveLength(4);
	});

	it('applies a different minimum to cached facts', async () => {
		const { exec } = fakeExec('openjdk version "25.0.1"');
		const base = { command: 'java', exec, findProgram: found };
		expect((await checkJava({ ...base, minimum: 25 })).status).toBe('ok');
		expect(await checkJava({ ...base, minimum: 26 })).toEqual({ status: 'tooOld', major: 25 });
	});
});
