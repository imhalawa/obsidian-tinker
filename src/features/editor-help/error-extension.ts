import type { EditorState, Extension } from '@codemirror/state';
import { hoverTooltip, ViewPlugin, type EditorView, type ViewUpdate } from '@codemirror/view';
import type { JavaDocument, JavaErrors } from '../java-help';
import type { BlockLocation, Diagnostic } from '../lsp';
import { codeBlocks, textForBlock } from './block-text';
import { createErrorMarks } from './error-marks';
import { errorOffsets } from './error-offsets';
import { errorTooltip } from './error-tooltip';
import { isUserEdit } from './user-edit';

export interface ErrorExtensionOptions {
	/** The fence word of the blocks to check. */
	language: string;
	errors: Pick<JavaErrors, 'open'>;
	/** The path of the note in this editor, or undefined when it holds no note. */
	notePath: (state: EditorState) => string | undefined;
}

interface Request {
	text: string;
	startLines: number[];
	/** Which block of the language is checked. */
	block: number;
}

/**
 * Whether the user changed the note. Obsidian's own edits, such as a paste, may not say so to
 * CodeMirror, so any change in the focused editor counts too. Loading a note is neither.
 */
function editedByUser(update: ViewUpdate, noteChanged: boolean): boolean {
	if (update.transactions.some((one) => one.docChanged && isUserEdit(one))) return true;
	return !noteChanged && update.view.hasFocus && update.startState.doc.length > 0;
}

/** The last block the change touched, or null. */
function editedBlock(update: ViewUpdate, blocks: readonly BlockLocation[]): number | null {
	const { doc } = update.state;
	let edited: number | null = null;
	update.changes.iterChangedRanges((_fromA, _toA, from, to) => {
		const first = doc.lineAt(from).number - 1;
		const last = doc.lineAt(to).number - 1;
		blocks.forEach((block, index) => {
			if (block.openLine <= last && block.closeLine >= first) edited = index;
		});
	});
	return edited;
}

/**
 * Checks a block when the user edits it, and underlines what is wrong in it, with the message on
 * hover. Opening a note does nothing.
 */
export function createErrorExtension(options: ErrorExtensionOptions): { extension: Extension } {
	const { language, notePath } = options;
	const marks = createErrorMarks(language);

	const checker = ViewPlugin.define((view: EditorView) => {
		let path = notePath(view.state);
		let document: JavaDocument<Request> | undefined;
		let destroyed = false;

		function show(diagnostics: Diagnostic[], request: Request): void {
			if (destroyed) return;
			const { doc } = view.state;
			const blocks = codeBlocks(doc.toString(), language);
			const block = blocks[request.block];
			if (!block || textForBlock(blocks, request.block).text !== request.text) return;
			const lineOffset = request.startLines.at(-1) ?? 0;
			view.dispatch({
				effects: marks.setErrors.of({
					block: request.block,
					bodies: blocks.map((one) => one.body),
					errors: errorOffsets(doc, block, lineOffset, diagnostics),
				}),
			});
		}

		function close(): void {
			document?.close();
			document = undefined;
		}

		return {
			update(update: ViewUpdate) {
				const now = notePath(update.state);
				const noteChanged = path !== undefined && now !== path;
				path = now;
				if (noteChanged) {
					close();
					// A change cannot be dispatched from inside an update.
					queueMicrotask(() => {
						if (!destroyed) view.dispatch({ effects: marks.clear.of(null) });
					});
				}
				if (path === undefined || !update.docChanged) return;
				if (!editedByUser(update, noteChanged)) return;
				const blocks = codeBlocks(update.state.doc.toString(), language);
				const index = editedBlock(update, blocks);
				if (index === null) return;
				document ??= options.errors.open(show);
				document.check({ ...textForBlock(blocks, index), block: index });
			},
			destroy() {
				destroyed = true;
				close();
			},
		};
	});

	const tooltip = hoverTooltip(
		(view, position) => errorTooltip(view, marks.errors(view.state), position),
		{ hideOnChange: true },
	);

	return { extension: [marks.extension, checker, tooltip] };
}
