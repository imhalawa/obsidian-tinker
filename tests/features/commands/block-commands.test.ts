import type { Editor, MarkdownFileInfo, Plugin } from 'obsidian';
import { describe, expect, it } from 'vitest';
import { registerBlockCommands, registerJavaCommands } from '../../../src/features/commands';
import { defaultLanguages } from '../../../src/features/language-map';

type Check = (checking: boolean, editor: Editor, context: MarkdownFileInfo) => boolean;

const note = ['# T', '```python', 'print(1)', '```', 'text'].join('\n');

function setup(
	languages = defaultLanguages('linux'),
	sessions = { interruptible: true, has: true },
) {
	const log: string[] = [];
	const commands = new Map<string, { name: string; check?: Check; run?: () => void }>();
	const plugin = {
		addCommand: (command: {
			id: string;
			name: string;
			editorCheckCallback?: Check;
			callback?: () => void;
			hotkeys?: unknown;
		}) => {
			if (command.hotkeys !== undefined) throw new Error('commands have no default hotkeys');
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
			interrupt: (path: string, index: number) => log.push(`interrupt ${path}#${index}`),
			canInterrupt: () => sessions.interruptible,
		} as never,
		hasJavaSession: (path) => sessions.has && path === 'a.md',
		restartJavaSession: (path) => log.push(`restart ${path}`),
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

	it('interrupts the block under the cursor when it can be interrupted', () => {
		const { call, log } = setup();
		expect(call('interrupt-block', 2)).toBe(true);
		expect(log).toEqual(['interrupt a.md#0']);
	});

	it('offers no interrupt for a block that cannot be interrupted, or outside a block', () => {
		const none = setup(undefined, { interruptible: false, has: true });
		expect(none.call('interrupt-block', 2)).toBe(false);
		expect(setup().call('interrupt-block', 4)).toBe(false);
	});

	it('can interrupt a block whose language was removed from the settings', () => {
		const { call, log } = setup([]);
		expect(call('interrupt-block', 2)).toBe(true);
		expect(log).toEqual(['interrupt a.md#0']);
	});

	it('restarts the Java session of the note, wherever the cursor is', () => {
		const { call, log } = setup();
		expect(call('restart-java-session', 4)).toBe(true);
		expect(log).toEqual(['restart a.md']);
	});

	it('offers a restart only for a note that has a Java session', () => {
		expect(
			setup(undefined, { interruptible: true, has: false }).call('restart-java-session', 2),
		).toBe(false);
		expect(setup().call('restart-java-session', 2, 'b.md')).toBe(false);
		expect(setup().call('restart-java-session', 2, null)).toBe(false);
	});

	it('names the commands plainly and gives them no hotkey', () => {
		const { commands } = setup();
		expect(commands.get('interrupt-block')?.name).toBe('Interrupt block at cursor');
		expect(commands.get('restart-java-session')?.name).toBe(
			'Restart Java session of this note',
		);
		expect(commands.get('stop-all')?.name).toBe('Stop all running blocks');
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
