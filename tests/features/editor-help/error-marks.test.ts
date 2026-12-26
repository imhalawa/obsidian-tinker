import { EditorState, type TransactionSpec } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import { codeBlocks } from '../../../src/features/editor-help/block-text';
import { createErrorMarks } from '../../../src/features/editor-help/error-marks';

const note = 'Prose\n```java\nint a = x;\nint b = 1;\n```\n```java\nint c = y;\n```';
const marks = createErrorMarks('java');

/** A note with an error on `x` in the first block and one on `y` in the second. */
function marked(text = note) {
	let state = EditorState.create({ doc: text, extensions: marks.extension });
	const bodies = codeBlocks(text, 'java').map((block) => block.body);
	for (const [block, name] of ['x', 'y'].entries()) {
		const from = text.indexOf(`= ${name}`) + 2;
		state = state.update({
			effects: marks.setErrors.of({
				block,
				bodies,
				errors: [{ from, to: from + 1, message: name }],
			}),
		}).state;
	}
	return state;
}

/** The marked text of each error, after one change to the note. */
function after(change: TransactionSpec) {
	const state = marked().update(change).state;
	return marks.errors(state).map((one) => state.sliceDoc(one.from, one.to));
}

const insert = (before: string, text: string, userEvent = 'input.type') => ({
	changes: { from: note.indexOf(before), insert: text },
	userEvent,
});

describe('error marks', () => {
	it('marks the errors of each block', () => {
		expect(marks.errors(marked()).map((one) => one.message)).toEqual(['x', 'y']);
	});

	it('replaces the errors of one block only', () => {
		const state = marked().update({
			effects: marks.setErrors.of({ block: 0, bodies: [], errors: [] }),
		}).state;
		expect(marks.errors(state).map((one) => one.message)).toEqual(['y']);
	});

	it('moves the marks with their text when prose changes', () => {
		expect(after(insert('Prose', 'More '))).toEqual(['x', 'y']);
	});

	it('keeps an untouched mark of the block being typed in, and drops those of later blocks', () => {
		expect(after(insert('int b', 'int d = 2;\n'))).toEqual(['x']);
	});

	it('drops a mark whose text is typed over', () => {
		expect(after({ changes: { from: note.indexOf('x'), insert: 'q' } })).toEqual([]);
	});

	it('keeps the marks of earlier blocks when a later one changes', () => {
		expect(after(insert('int c', 'int d = 2;\n'))).toEqual(['x', 'y']);
	});

	it('drops the marks of a block changed by something other than typing', () => {
		expect(after(insert('int b', 'int d = 2;\n', 'set'))).toEqual([]);
	});

	it('drops the mark of a block that goes away', () => {
		const from = note.indexOf('```java\nint c');
		expect(after({ changes: { from, to: note.length }, userEvent: 'delete' })).toEqual(['x']);
	});

	it('drops the marks when a fence no longer says Java', () => {
		const from = note.indexOf('java');
		expect(after({ changes: { from, to: from + 4, insert: 'text' } })).toEqual([]);
	});
});
