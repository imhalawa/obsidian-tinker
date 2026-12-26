import type { Editor, MarkdownFileInfo, Plugin } from 'obsidian';
import { describe, expect, it } from 'vitest';
import { registerBatchCommands } from '../../../src/features/commands';
import { defaultLanguages } from '../../../src/features/language-map';
import type { BlockResult } from '../../../src/features/commands/run-in-order';

type Check = (checking: boolean, editor: Editor, context: MarkdownFileInfo) => boolean;

const note = [
	'# T', // 0
	'```java', // 1
	'int a = 1;', // 2
	'```', // 3
	'```python', // 4
	'print(1)', // 5
	'```', // 6
	'```java', // 7
	'int b = 2;', // 8
	'```', // 9
	'```java', // 10
	'int c = 3;', // 11
	'```', // 12
].join('\n');

function setup(options: { results?: BlockResult[]; restarts?: boolean; share?: boolean } = {}) {
	const log: string[] = [];
	const commands = new Map<string, { name: string; check: Check }>();
	const plugin = {
		addCommand: (command: {
			id: string;
			name: string;
			editorCheckCallback: Check;
			hotkeys?: unknown;
		}) => {
			if (command.hotkeys !== undefined) throw new Error('commands have no default hotkeys');
			commands.set(command.id, { name: command.name, check: command.editorCheckCallback });
		},
	} as unknown as Plugin;
	const results = [...(options.results ?? [])];
	registerBatchCommands(plugin, {
		getLanguages: () => defaultLanguages('linux'),
		shareJava: () => options.share ?? true,
		runBlock: (path, index, language, code) => {
			log.push(`run ${path}#${index} ${language} ${code}`);
			return Promise.resolve(results.shift() ?? 'ok');
		},
		requestRun: (path, index) => log.push(`request ${path}#${index}`),
		restartJavaSession: (path) => {
			log.push(`restart ${path}`);
			return Promise.resolve(options.restarts ?? true);
		},
		notify: (message) => log.push(`notify ${message}`),
	});
	const editor = (line: number) =>
		({
			getValue: () => note,
			getCursor: () => ({ line, ch: 0 }),
			setCursor: (position: { line: number; ch: number }) =>
				log.push(`cursor ${position.line}:${position.ch}`),
		}) as unknown as Editor;
	const call = async (id: string, line: number, path: string | null = 'a.md') => {
		const context = { file: path === null ? null : { path } } as unknown as MarkdownFileInfo;
		const available = commands.get(id)?.check(true, editor(line), context);
		const ran = commands.get(id)?.check(false, editor(line), context);
		// The command starts work that finishes later.
		await new Promise((resolve) => setTimeout(resolve, 0));
		return { available, ran };
	};
	return { log, commands, call };
}

describe('batch commands', () => {
	it('names the commands plainly', () => {
		const { commands } = setup();
		expect([...commands.entries()].map(([id, { name }]) => [id, name])).toEqual([
			['run-all-java-blocks', 'Run all Java blocks in this note'],
			['run-java-blocks-above', 'Run Java blocks above the cursor and this one'],
			['run-java-blocks-below', 'Run this Java block and the ones below'],
			['run-block-and-next', 'Run block and go to next'],
			['restart-java-and-run-all', 'Restart Java session and run all blocks'],
		]);
	});

	it('runs the Java blocks in note order and tells how many it skipped', async () => {
		const { call, log } = setup();
		await call('run-all-java-blocks', 0);
		expect(log).toEqual([
			'run a.md#0 java int a = 1;',
			'run a.md#2 java int b = 2;',
			'run a.md#3 java int c = 3;',
			'notify Skipped 1 block that is not Java or has a package line.',
		]);
	});

	it('runs the blocks above the cursor and the one it is in', async () => {
		const { call, log } = setup();
		await call('run-java-blocks-above', 8);
		expect(log.filter((entry) => entry.startsWith('run '))).toEqual([
			'run a.md#0 java int a = 1;',
			'run a.md#2 java int b = 2;',
		]);
	});

	it('runs this block and the ones below', async () => {
		const { call, log } = setup();
		await call('run-java-blocks-below', 8);
		expect(log.filter((entry) => entry.startsWith('run '))).toEqual([
			'run a.md#2 java int b = 2;',
			'run a.md#3 java int c = 3;',
		]);
	});

	it('stops at the first block that fails and says so', async () => {
		const { call, log } = setup({ results: ['ok', 'failed'] });
		await call('run-all-java-blocks', 0);
		expect(log).toEqual([
			'run a.md#0 java int a = 1;',
			'run a.md#2 java int b = 2;',
			'notify Stopped at block 3 because it failed. 1 block did not run. Skipped 1 block that is not Java or has a package line.',
		]);
	});

	it('says so when there is nothing to run', async () => {
		const { call, log } = setup({ share: false });
		await call('run-all-java-blocks', 0);
		expect(log).toEqual([
			'notify No Java blocks to run. Turn on sharing between Java blocks in the settings.',
		]);
	});

	it('is not offered without a note', async () => {
		const { call } = setup();
		expect((await call('run-all-java-blocks', 0, null)).available).toBe(false);
	});

	it('restarts the session before it runs everything', async () => {
		const { call, log } = setup();
		await call('restart-java-and-run-all', 0);
		expect(log[0]).toBe('restart a.md');
		expect(log.filter((entry) => entry.startsWith('run '))).toHaveLength(3);
	});

	it('runs nothing when the restart failed', async () => {
		const { call, log } = setup({ restarts: false });
		await call('restart-java-and-run-all', 0);
		expect(log).toEqual(['restart a.md']);
	});

	it('runs the block at the cursor and moves to the next block', async () => {
		const { call, log } = setup();
		await call('run-block-and-next', 2);
		expect(log).toEqual(['request a.md#0', 'cursor 5:0']);
	});

	it('stays where it is after the last block', async () => {
		const { call, log } = setup();
		await call('run-block-and-next', 11);
		expect(log).toEqual(['request a.md#3']);
	});

	it('is offered only inside a block', async () => {
		const { call } = setup();
		expect((await call('run-block-and-next', 0)).available).toBe(false);
	});
});
