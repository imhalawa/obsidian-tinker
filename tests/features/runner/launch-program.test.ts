import { describe, expect, it } from 'vitest';
import { launchProgram } from '../../../src/features/runner';

function launch(args: string[], extra: { env?: Record<string, string> } = {}) {
	const output: string[] = [];
	let finished = 0;
	const handle = launchProgram({
		invocation: { program: process.execPath, args },
		workingDirectory: process.cwd(),
		platform: process.platform,
		listeners: { onOutput: (_stream, text) => output.push(text) },
		onFinished: () => {
			finished += 1;
		},
		...extra,
	});
	return { handle, output, finishedCount: () => finished };
}

describe('launchProgram', () => {
	it('runs a program and reports its output and exit code', async () => {
		const { handle, output } = launch(['-e', 'console.log("hello")']);
		const result = await handle.result;
		expect(output.join('')).toBe('hello\n');
		expect(result).toMatchObject({ kind: 'exited', exitCode: 0 });
	});

	it('calls onFinished once, when the result is ready', async () => {
		const { handle, finishedCount } = launch(['-e', '0']);
		await handle.result;
		expect(finishedCount()).toBe(1);
	});

	it('passes the extra environment to the program', async () => {
		const { handle, output } = launch(['-e', 'console.log(process.env.TINKER_LAUNCH)'], {
			env: { TINKER_LAUNCH: 'set' },
		});
		await handle.result;
		expect(output.join('')).toBe('set\n');
	});

	it('reports a missing command and calls onFinished', async () => {
		const finishedCalls: number[] = [];
		const handle = launchProgram({
			invocation: { program: 'tinker-no-such-program', args: [] },
			workingDirectory: process.cwd(),
			platform: process.platform,
			listeners: { onOutput: () => undefined },
			onFinished: () => finishedCalls.push(1),
		});
		expect(await handle.result).toMatchObject({
			kind: 'failed-to-start',
			reason: 'command-not-found',
			program: 'tinker-no-such-program',
		});
		expect(finishedCalls).toEqual([1]);
	});

	it('stops a program that never ends', async () => {
		const { handle } = launch(['-e', 'setInterval(() => undefined, 1000)']);
		await handle.stop();
		expect((await handle.result).kind).toBe('stopped');
	});
});
