import { EditorSelection, EditorState } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { describe, expect, it } from 'vitest';
import { shiftEnterKeydown } from '../../../src/features/commands/shift-enter-extension';
import { defaultLanguages } from '../../../src/features/language-map';

const note = ['# T', '```java', 'int a;', '```', 'text', '```java', 'int b;', '```'].join('\n');

function setup(options: { enabled?: boolean; path?: string | undefined } = {}) {
	const log: string[] = [];
	const handler = shiftEnterKeydown({
		enabled: () => options.enabled ?? true,
		pathOf: () => ('path' in options ? options.path : 'a.md'),
		getLanguages: () => defaultLanguages('linux'),
		requestRun: (path, index, language, code) =>
			log.push(`run ${path}#${index} ${language} ${code}`),
	});
	const press = (line: number, key: Partial<KeyboardEvent> = {}) => {
		const state = EditorState.create({ doc: note });
		const position = state.doc.line(line + 1).from;
		const withCursor = state.update({ selection: EditorSelection.cursor(position) }).state;
		const view = {
			state: withCursor,
			dispatch: (spec: { selection: { anchor: number } }) =>
				log.push(`cursor line ${withCursor.doc.lineAt(spec.selection.anchor).number - 1}`),
		} as unknown as EditorView;
		const event = {
			key: 'Enter',
			shiftKey: true,
			repeat: false,
			preventDefault: () => log.push('prevent default'),
			...key,
		} as KeyboardEvent;
		return handler(event, view);
	};
	return { log, press };
}

describe('Shift+Enter in a block', () => {
	it('runs the block and moves to the first code line of the next one', () => {
		const { press, log } = setup();
		expect(press(2)).toBe(true);
		expect(log).toEqual(['prevent default', 'run a.md#0 java int a;', 'cursor line 6']);
	});

	it('runs the last block and stays', () => {
		const { press, log } = setup();
		expect(press(6)).toBe(true);
		expect(log).toEqual(['prevent default', 'run a.md#1 java int b;']);
	});

	it('falls through in text, so the key keeps its meaning', () => {
		const { press, log } = setup();
		expect(press(4)).toBe(false);
		expect(log).toEqual([]);
	});

	it('falls through when the setting is off', () => {
		const { press, log } = setup({ enabled: false });
		expect(press(2)).toBe(false);
		expect(log).toEqual([]);
	});

	it('falls through for a note without a file', () => {
		const { press } = setup({ path: undefined });
		expect(press(2)).toBe(false);
	});

	it('runs one block when the key is held down, not the whole note', () => {
		const { press, log } = setup();
		expect(press(2, { repeat: true })).toBe(true);
		expect(log).toEqual(['prevent default']);
	});

	it('lets a held key keep its meaning in text', () => {
		const { press, log } = setup();
		expect(press(4, { repeat: true })).toBe(false);
		expect(log).toEqual([]);
	});

	it('ignores other keys and other modifiers', () => {
		const { press, log } = setup();
		expect(press(2, { key: 'a' })).toBe(false);
		expect(press(2, { shiftKey: false })).toBe(false);
		expect(press(2, { ctrlKey: true })).toBe(false);
		expect(press(2, { altKey: true })).toBe(false);
		expect(press(2, { metaKey: true })).toBe(false);
		expect(log).toEqual([]);
	});
});
