import { StateEffect, StateField, type EditorState, type Transaction } from '@codemirror/state';
import { Decoration, EditorView } from '@codemirror/view';
import { codeBlocks } from './block-text';
import { isUserEdit } from './user-edit';

export interface BlockError {
	/** Document offsets. */
	from: number;
	to: number;
	message: string;
}

interface Mark extends BlockError {
	/** Which block of the language it belongs to. */
	block: number;
	/** The block changed since the error was found, so it waits for a new check. */
	stale?: boolean;
}

interface Marks {
	/** The code of every block when the errors were found. */
	bodies: readonly string[];
	errors: readonly Mark[];
}

const underline = Decoration.mark({ class: 'tinker-error' });

/** The index of the first block whose code differs, or null when none does. */
function firstChanged(before: readonly string[], after: readonly string[]): number | null {
	const length = Math.max(before.length, after.length);
	for (let index = 0; index < length; index++) if (before[index] !== after[index]) return index;
	return null;
}

/**
 * The errors that still hold after a change. A block's errors depend on the blocks before it, so
 * those of blocks after the first changed one go. The changed block itself keeps the errors the
 * user did not type on, until the next check replaces them.
 */
function afterChange(marks: Marks, transaction: Transaction, language: string): Marks {
	if (marks.errors.length === 0) return marks;
	const bodies = codeBlocks(transaction.state.doc.toString(), language).map(
		(block) => block.body,
	);
	const changed = firstChanged(marks.bodies, bodies) ?? Infinity;
	const rechecked = isUserEdit(transaction) && bodies.length === marks.bodies.length;
	const { changes } = transaction;
	const errors = marks.errors
		.filter(
			(mark) =>
				(mark.block < changed || (mark.block === changed && rechecked)) &&
				!changes.touchesRange(mark.from, mark.to),
		)
		.map((mark) => ({
			...mark,
			stale: mark.stale || mark.block === changed,
			from: changes.mapPos(mark.from, 1),
			to: changes.mapPos(mark.to, -1),
		}));
	return { bodies, errors };
}

/** The errors drawn in an editor, as CodeMirror state. */
export function createErrorMarks(language: string) {
	const setErrors = StateEffect.define<{
		block: number;
		bodies: readonly string[];
		errors: readonly BlockError[];
	}>();
	const clear = StateEffect.define();
	const none: Marks = { bodies: [], errors: [] };
	const field = StateField.define<Marks>({
		create: () => none,
		update(value, transaction) {
			let next = transaction.docChanged ? afterChange(value, transaction, language) : value;
			for (const effect of transaction.effects) {
				if (effect.is(clear)) next = none;
				if (!effect.is(setErrors)) continue;
				const { block, bodies, errors } = effect.value;
				// A stale block whose own check was overtaken by this one gets no new result.
				const others = next.errors.filter((mark) => mark.block !== block && !mark.stale);
				next = {
					bodies,
					errors: [...others, ...errors.map((error) => ({ ...error, block }))],
				};
			}
			return next;
		},
		// Outer, so the highlighter's token elements sit inside one underline and do not cut it up.
		provide: (self) =>
			EditorView.outerDecorations.from(self, ({ errors }) =>
				Decoration.set(
					errors.map((mark) => underline.range(mark.from, mark.to)),
					true,
				),
			),
	});
	return {
		extension: field,
		setErrors,
		clear,
		errors: (state: EditorState): readonly BlockError[] => state.field(field).errors,
	};
}
