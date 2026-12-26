import type { EditorView, Tooltip } from '@codemirror/view';
import type { BlockError } from './error-marks';

/** What is wrong at this place, to show while the pointer rests there. */
export function errorTooltip(
	view: EditorView,
	errors: readonly BlockError[],
	position: number,
): Tooltip | null {
	const here = errors.filter((error) => error.from <= position && position <= error.to);
	if (here.length === 0) return null;
	return {
		pos: Math.min(...here.map((error) => error.from)),
		end: Math.max(...here.map((error) => error.to)),
		above: true,
		create() {
			const page = view.dom.ownerDocument;
			const dom = page.createElement('div');
			dom.className = 'tinker-error-tooltip';
			for (const { message } of here) {
				const line = page.createElement('div');
				// The word says it is an error; the colour alone would not.
				line.textContent = `Error: ${message}`;
				dom.append(line);
			}
			return { dom };
		},
	};
}
