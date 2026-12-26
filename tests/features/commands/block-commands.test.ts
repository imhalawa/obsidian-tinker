import type { Editor, MarkdownFileInfo, Plugin } from 'obsidian';
import { describe, expect, it } from 'vitest';
import { registerBlockCommands, registerJavaCommands } from '../../../src/features/commands';
import { defaultLanguages } from '../../../src/features/language-map';

type Check = (checking: boolean, editor: Editor, context: MarkdownFileInfo) => boolean;

const note = ['# T', '```python', 'print(1)', '```', 'text'].join('\n');

function setup(languages = defaultLanguages('linux')) {
	const log: string[] = [];
	const commands = new Map<string, { name: string; check?: Check; run?: () => void }>();
	const plugin = {
		addCommand: (command: {
			id: string;
			name: string;
			editorCheckCallback?: Check;
			callback?: () => void;
		}) => {
			commands.set(command.id, {
				name: command.name,
				check: command.editorCheckCallback,
				run: command.callback,
			});
		},
	} as unknown as Plugin;
	let focusResult = true;
	registerBlockCommands(plugin, {
		registry: {
			stop: (path: string, index: number) => log.push(`stop ${path}#${index}`),
			clear: (path: string, index: number) => log.push(`clear ${path}#${index}`),
			stopAll: () => log.push('stop all'),
		} as never,
		directory: {
			focusOutput: (path: string, index: number) => {
				log.push(`focus ${path}#${index}`);
				return focusResult;
			},
		} as never,
		getLanguages: () => languages,
		requestRun: (path, index, language, code) =>
			log.push(`run ${path}#${index} ${language} ${code}`),
		notify: (message) => log.push(`notify ${message}`),
	});
	const editor = (line: number, text = note) =>
		({ getValue: () => text, getCursor: () => ({ line, ch: 0 }) }) as unknown as Editor;
	const context = (path: string | null) =>
		({ file: path === null ? null : { path } }) as unknown as MarkdownFileInfo;
	const call = (id: string, line: number, path: string | null = 'a.md', checking = false) =>
		commands.get(id)?.check?.(checking, editor(line), context(path));
	return { log, commands, call, setFocus: (value: boolean) => (focusResult = value) };
}

describe('block commands', () => {
	it('runs the block under the cursor with its code', () => {
		const { call, log } = setup();
		expect(call('run-block', 2)).toBe(true);
		expect(log).toEqual(['run a.md#0 python print(1)']);
	});

	it('also works with the cursor on a fence line', () => {
		const { call, log } = setup();
		call('run-block', 1);
		call('run-block', 3);
		expect(log).toHaveLength(2);
	});

	it('is not available outside a block, without a file, or for unknown languages', () => {
		const { call, log } = setup();
		expect(call('run-block', 4)).toBe(false);
		expect(call('run-block', 2, null)).toBe(false);
		expect(call('run-block', 2, 'a.md')).toBe(true);
		const none = setup([]);
		expect(none.call('run-block', 2)).toBe(false);
		expect(log).toHaveLength(1);
		expect(none.log).toEqual([]);
	});

	it('only reports availability while checking', () => {
		const { call, log } = setup();
		expect(call('run-block', 2, 'a.md', true)).toBe(true);
		expect(log).toEqual([]);
	});

	it('stops, clears and focuses the block under the cursor', () => {
		const { call, log } = setup();
		call('stop-block', 2);
		call('clear-block', 2);
		call('focus-output', 2);
		expect(log).toEqual(['stop a.md#0', 'clear a.md#0', 'focus a.md#0']);
	});

	it('can stop a block whose language was removed from the settings', () => {
		const { call, log } = setup([]);
		expect(call('stop-block', 2)).toBe(true);
		expect(call('run-block', 2)).toBe(false);
		expect(log).toEqual(['stop a.md#0']);
	});

	it('says so when there is no output to focus', () => {
		const { call, log, setFocus } = setup();
		setFocus(false);
		call('focus-output', 2);
		expect(log).toEqual(['focus a.md#0', 'notify This block has no output to focus yet.']);
	});

	it('stops all running blocks from anywhere', () => {
		const { commands, log } = setup();
		commands.get('stop-all')?.run?.();
		expect(log).toEqual(['stop all']);
	});
});

describe('Java commands', () => {
	function register() {
		const log: string[] = [];
		const commands = new Map<string, { name: string; hotkeys?: unknown; check: Check }>();
		const plugin = {
			addCommand: (command: {
				id: string;
				name: string;
				hotkeys?: unknown;
				editorCheckCallback: Check;
			}) => {
				commands.set(command.id, {
					name: command.name,
					hotkeys: command.hotkeys,
					check: command.editorCheckCallback,
				});
			},
		} as unknown as Plugin;
		const editor = {} as Editor;
		const show = (what: string) => (target: Editor, checking: boolean) => {
			log.push(`${what} ${target === editor} ${checking}`);
			return what === 'docs';
		};
		registerJavaCommands(plugin, { showDocs: show('docs'), showSignature: show('signature') });
		const call = (id: string, checking: boolean) =>
			commands.get(id)?.check(checking, editor, {} as MarkdownFileInfo);
		return { log, commands, call };
	}

	it('names them in sentence case and gives them no default key', () => {
		const { commands } = register();

		expect([...commands].map(([id, { name, hotkeys }]) => [id, name, hotkeys])).toEqual([
			['show-java-docs', 'Show Java docs at cursor', undefined],
			['show-java-signature', 'Show Java signature at cursor', undefined],
		]);
	});

	it('passes the editor and the check on, and says what the editor says', () => {
		const { call, log } = register();

		expect(call('show-java-docs', true)).toBe(true);
		expect(call('show-java-signature', false)).toBe(false);

		expect(log).toEqual(['docs true true', 'signature true false']);
	});
});
