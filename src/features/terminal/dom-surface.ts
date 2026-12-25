import type { OutputSurface } from '../block-ui';

export interface DomSurfaceOptions {
	maxLines: number;
}

const escapeCharacter = String.fromCharCode(27);
const escapeSequence = new RegExp(
	`${escapeCharacter}(?:\\[[0-?]*[ -/]*[@-~]|[@-Z\\\\-_]|\\[[0-?]*[ -/]*$|\\[?$)`,
	'g',
);

/** Removes color and cursor codes. Phase 1 languages do not need them. */
export function stripAnsi(text: string): string {
	return text.replace(escapeSequence, '');
}

/** Shows program output as lines of text in an element the plugin owns. */
export function createDomSurface(
	container: HTMLElement,
	options: DomSurfaceOptions,
): OutputSurface {
	const document = container.ownerDocument;
	const root = document.createElement('div');
	root.className = 'tinker-output';
	root.setAttribute('role', 'log');
	root.setAttribute('tabindex', '0');
	root.setAttribute('aria-live', 'off');
	container.append(root);

	let dropped = 0;
	let notice: HTMLElement | null = null;
	let open: { line: HTMLElement; stream: string } | null = null;

	const line = (): HTMLElement => {
		const element = document.createElement('div');
		element.className = 'tinker-line';
		root.append(element);
		return element;
	};

	const trim = () => {
		const lines = root.querySelectorAll('.tinker-line');
		for (let index = 0; index < lines.length - options.maxLines; index++) {
			const oldest = lines[index];
			if (oldest === open?.line) open = null;
			oldest?.remove();
			dropped++;
		}
		if (dropped === 0) return;
		notice ??= document.createElement('div');
		notice.className = 'tinker-dropped';
		notice.textContent = `${dropped} earlier line${dropped === 1 ? '' : 's'} dropped`;
		root.prepend(notice);
	};

	let returnPending = false;

	const append = (stream: 'stdout' | 'stderr' | 'input', text: string) => {
		if (open && open.stream !== stream && stream !== 'input') open = null;
		const target = open?.line ?? line();
		open = { line: target, stream };
		if (text === '') return;
		if (returnPending && stream !== 'input') target.textContent = '';
		returnPending = false;
		const span = document.createElement('span');
		span.className =
			stream === 'stderr' ? 'tinker-stderr' : stream === 'input' ? 'tinker-input-echo' : '';
		span.textContent = text;
		target.append(span);
	};

	const stickToBottom = () => root.scrollTop + root.clientHeight >= root.scrollHeight - 4;

	return {
		write(stream, rawText) {
			const follow = stickToBottom();
			const pieces = stripAnsi(rawText).replace(/\r\n/g, '\n').split('\n');
			pieces.forEach((piece, index) => {
				const isLast = index === pieces.length - 1;
				if (piece === '' && isLast) return;
				piece.split('\r').forEach((part, partIndex) => {
					if (partIndex > 0) returnPending = true;
					append(stream, part);
				});
				if (!isLast) {
					open = null;
					returnPending = false;
				}
			});
			trim();
			if (follow) root.scrollTop = root.scrollHeight;
		},
		clear() {
			root.textContent = '';
			dropped = 0;
			notice = null;
			open = null;
			returnPending = false;
		},
		focus() {
			root.focus();
		},
		dispose() {
			root.remove();
		},
	};
}
