import type { Hover, SignatureHelp } from '../lsp';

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

/** A call's signature, with the parameter being written set apart. */
export function signatureElement(page: Document, help: SignatureHelp): HTMLElement {
	const element = box(page, 'tinker-signature-tooltip');
	const { label, parameter, documentation, number, count } = help;
	const signature = part(element, 'tinker-docs-signature', '');
	if (parameter) {
		const [from, to] = parameter;
		const active = page.createElement('strong');
		active.className = 'tinker-active-parameter';
		active.textContent = label.slice(from, to);
		signature.append(label.slice(0, from), active, label.slice(to));
	} else {
		signature.textContent = label;
	}
	if (documentation) part(element, 'tinker-docs-text', documentation);
	if (count > 1) part(element, 'tinker-docs-count', `${number} of ${count}`);
	return element;
}
