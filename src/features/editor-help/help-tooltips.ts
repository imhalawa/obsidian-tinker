import type { Hover } from '../lsp';

/** Adds a part with this text. Text only: what a comment says is never read as markup. */
function part(parent: HTMLElement, className: string, text: string): HTMLElement {
	const element = parent.ownerDocument.createElement('div');
	element.className = className;
	element.textContent = text;
	parent.append(element);
	return element;
}

function box(page: Document, className: string): HTMLElement {
	const element = page.createElement('div');
	element.className = className;
	element.setAttribute('role', 'tooltip');
	return element;
}

/** What a name is, with what is written about it. */
export function docsElement(page: Document, { signature, text }: Hover): HTMLElement {
	const element = box(page, 'tinker-docs-tooltip');
	if (signature) part(element, 'tinker-docs-signature', signature);
	if (text) part(element, 'tinker-docs-text', text);
	return element;
}
