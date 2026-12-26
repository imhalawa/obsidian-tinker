import { ChildProcess } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createJavaEngineHost } from '../../../src/features/java-help';
import { EngineUnavailableError } from '../../../src/features/lsp';

let tempRoot = '';
beforeEach(() => {
	tempRoot = mkdtempSync(join(tmpdir(), 'tinker-java-host-test-'));
});
afterEach(() => {
	rmSync(tempRoot, { recursive: true, force: true });
});

function setup() {
	const children: ChildProcess[] = [];
	const spawnPrograms: string[] = [];
	const timeouts: { ms: number; run: () => void }[] = [];
	let now = 0;
	const host = createJavaEngineHost({
		java: '/jdk/bin/java',
		tempRoot,
		sources: { 'TinkerJava.java': 'class TinkerJava {}' },
		spawn: (program) => {
			spawnPrograms.push(program);
			const child = Object.assign(new ChildProcess(), {
				pid: 4242,
				stdin: new PassThrough(),
				stdout: new PassThrough(),
				stderr: new PassThrough(),
			});
			children.push(child);
			return child;
		},
		timers: {
			setTimeout(run, ms) {
				const entry = { ms, run };
				timeouts.push(entry);
				return entry;
			},
			clearTimeout(handle) {
				timeouts.splice(timeouts.indexOf(handle as (typeof timeouts)[number]), 1);
			},
		},
		now: () => now,
	});
	return {
		host,
		children,
		spawnPrograms,
		timeouts,
		advance: (ms: number) => (now += ms),
	};
}

describe('createJavaEngineHost', () => {
	it('does not start Java before first use', () => {
		const { spawnPrograms } = setup();
		expect(spawnPrograms).toEqual([]);
		expect(readdirSync(tempRoot)).toEqual([]);
	});

	it('starts Java on first use and stops after ten idle minutes', async () => {
		const { host, spawnPrograms, timeouts } = setup();
		await host.use();
		expect(spawnPrograms).toEqual(['/jdk/bin/java']);
		expect(timeouts.map((timer) => timer.ms)).toEqual([600_000]);
	});

	it('uses words after Java stops twice within a minute', async () => {
		const { host, children, advance } = setup();
		await host.use();
		children[0]?.emit('exit', 1, null);
		advance(5000);
		await host.use();
		children[1]?.emit('exit', 1, null);
		await expect(host.use()).rejects.toBeInstanceOf(EngineUnavailableError);
	});
});
