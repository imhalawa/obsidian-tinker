import { setTooltip } from 'obsidian';

/** Shows a tooltip when the pointer rests on the element, in the way Obsidian's own buttons do. */
export function setHoverTooltip(element: HTMLElement, text: string): void {
	setTooltip(element, text);
}
