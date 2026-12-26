import type { BlockEvent, BlockSession } from '../block-session';
import type { OutputSurface } from '../terminal';
import { describeState } from './describe-state';
import { createIcon, type IconName } from './icons';

export interface RunBarContext {
	/** The document that will hold the bar. Popout windows have their own. */
	document: Document;
	session: BlockSession;
	/** Says what the block is, for screen readers: "block 2, java". */
	blockLabel: string;
	isOlderCode(): boolean;
	/** Shows a tooltip on hover. Called again with new words when a button is renamed. */
	setTooltip(element: HTMLElement, text: string): void;
	onRun(): void;
	onClear(): void;
	createSurface(container: HTMLElement): OutputSurface;
}

export interface RunBar {
	element: HTMLElement;
	dispose(): void;
}

function create<K extends keyof HTMLElementTagNameMap>(
	parent: HTMLElement,
	tag: K,
	className?: string,
	text?: string,
): HTMLElementTagNameMap[K] {
	const element = parent.ownerDocument.createElement(tag);
	if (className) element.className = className;
	if (text !== undefined) element.textContent = text;
	parent.append(element);
	return element;
}

/** The strip under a block: buttons, status words, terminal and input line. Plain DOM, no Obsidian. */
export function createRunBar(context: RunBarContext): RunBar {
	const { session } = context;
	const root = context.document.createElement('div');
	root.className = 'tinker-bar';
	root.setAttribute('role', 'group');
	root.setAttribute('aria-label', `Run bar for ${context.blockLabel}`);

	const controls = create(root, 'div', 'tinker-controls');
	const iconButton = (icon: IconName, name: string, extra = '') => {
		const button = create(controls, 'button', `tinker-button ${extra}`.trim());
		button.type = 'button';
		button.append(createIcon(context.document, icon));
		let current = '';
		const rename = (label: string) => {
			// The bar renders on every output chunk. Only a changed name needs new work.
			if (label === current) return;
			current = label;
			button.setAttribute('aria-label', label);
			context.setTooltip(button, label);
		};
		rename(name);
		return { button, rename };
	};
	const run = iconButton('play', 'Run', 'tinker-run');
	const runButton = run.button;
	const stopButton = iconButton('stop', 'Stop', 'tinker-stop').button;
	const clearButton = iconButton('clear', 'Clear output', 'tinker-clear').button;
	const result = create(controls, 'span', 'tinker-result');
	const statusMark = create(result, 'span', 'tinker-mark');
	statusMark.setAttribute('aria-hidden', 'true');
	const status = create(result, 'span', 'tinker-status');
	status.setAttribute('role', 'status');
	status.setAttribute('aria-live', 'polite');

	const terminalRegion = create(root, 'div', 'tinker-terminal');
	terminalRegion.setAttribute('role', 'log');
	terminalRegion.setAttribute('aria-label', `Output of ${context.blockLabel}`);
	terminalRegion.hidden = true;

	const inputRow = create(root, 'div', 'tinker-input');
	const inputLabel = create(inputRow, 'span', 'tinker-input-label', 'Input');
	inputLabel.setAttribute('aria-hidden', 'true');
	const field = create(inputRow, 'input', 'tinker-input-field');
	field.type = 'text';
	const inputPlaceholder = 'Type here, Enter to send, Ctrl+D to end input';
	field.placeholder = inputPlaceholder;
	field.setAttribute('aria-label', `Input for ${context.blockLabel}`);

	let surface: OutputSurface | null = null;
	let hasOutput = session.log.lines().length > 0;
	const ensureSurface = (): OutputSurface => {
		terminalRegion.hidden = false;
		surface ??= context.createSurface(terminalRegion);
		return surface;
	};
	const stop = () => session.stop().catch(() => undefined);

	runButton.addEventListener('click', () => context.onRun());
	stopButton.addEventListener('click', () => void stop());
	clearButton.addEventListener('click', () => context.onClear());

	field.addEventListener('keydown', (event) => {
		if (event.isComposing) return;
		if (field.disabled) return;
		if (event.key === 'Enter') {
			event.preventDefault();
			const line = field.value;
			field.value = '';
			session.sendInput(line);
		} else if (event.key === 'd' && event.ctrlKey) {
			event.preventDefault();
			session.endInput();
			field.value = '';
			field.disabled = true;
			field.placeholder = 'Input closed';
		} else if (event.key === 'Escape') {
			event.preventDefault();
			field.blur();
		} else if (
			event.key === 'c' &&
			event.ctrlKey &&
			field.selectionStart === field.selectionEnd
		) {
			event.preventDefault();
			void stop();
		}
	});

	let shownStatus = '';
	const render = () => {
		const { state } = session;
		const running = state.kind === 'running';
		run.rename(state.kind === 'idle' || state.kind === 'failed-to-start' ? 'Run' : 'Run again');
		runButton.hidden = running;
		stopButton.hidden = !running;
		clearButton.hidden = running || !hasOutput;
		inputRow.hidden = !running;
		inputRow.classList.toggle(
			'tinker-waiting',
			state.kind === 'running' && state.waitingForInput,
		);
		const text = describeState(state, context.isOlderCode());
		// The tick is only a picture, so a screen reader is told in words that the run worked.
		const worked = state.kind === 'finished' && !context.isOlderCode();
		const key = `${worked}|${text}`;
		if (key !== shownStatus) {
			shownStatus = key;
			const spoken = worked
				? create(status, 'span', 'tinker-visually-hidden', 'Finished in ')
				: null;
			status.replaceChildren(
				...(spoken ? [spoken] : []),
				context.document.createTextNode(text),
			);
		}
		const failed = state.kind === 'failed' || state.kind === 'failed-to-start';
		status.classList.toggle('tinker-error', failed);
		const mark =
			state.kind === 'running'
				? state.waitingForInput
					? 'waiting'
					: 'running'
				: state.kind === 'finished'
					? 'ok'
					: failed
						? 'error'
						: 'none';
		statusMark.className = `tinker-mark tinker-mark-${mark}`;
		statusMark.replaceChildren(
			...(mark === 'ok'
				? [createIcon(context.document, 'check')]
				: mark === 'error'
					? [createIcon(context.document, 'x')]
					: []),
		);
	};

	const onEvent = (event: BlockEvent) => {
		if (event.kind === 'output') {
			hasOutput = true;
			ensureSurface().write(event.stream, event.text);
		} else if (event.kind === 'input') {
			hasOutput = true;
			ensureSurface().write('input', `${event.text}\n`);
		} else if (event.kind === 'cleared') {
			hasOutput = false;
			// A new surface picks up the current limits from the settings.
			surface?.dispose();
			surface = null;
			terminalRegion.hidden = true;
		} else if (event.kind === 'state' && event.state.kind === 'running') {
			field.disabled = false;
			field.placeholder = inputPlaceholder;
			ensureSurface();
		}
		render();
	};

	const unsubscribe = session.subscribe(onEvent);

	if (session.state.kind === 'running') ensureSurface();
	const replayed = session.log.lines();
	replayed.forEach((line, position) => {
		const open = position === replayed.length - 1 && session.log.endsWithPartialLine();
		ensureSurface().write(line.stream, open ? line.text : `${line.text}\n`);
	});
	render();

	return {
		element: root,
		dispose() {
			unsubscribe();
			surface?.dispose();
			surface = null;
		},
	};
}
