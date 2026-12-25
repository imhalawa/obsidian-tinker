import type { BlockEvent, BlockSession } from '../block-session';
import { describeState } from './describe-state';

export interface OutputSurface {
	write(stream: 'stdout' | 'stderr' | 'input', text: string): void;
	clear(): void;
	focus(): void;
	dispose(): void;
}

export interface RunBarContext {
	/** The document that will hold the bar. Popout windows have their own. */
	document: Document;
	session: BlockSession;
	/** Says what the block is, for screen readers: "block 2, java". */
	blockLabel: string;
	isOlderCode(): boolean;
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
	const runButton = create(controls, 'button', 'tinker-button mod-cta');
	const stopButton = create(controls, 'button', 'tinker-button', 'Stop');
	const clearButton = create(controls, 'button', 'tinker-button', 'Clear');
	const status = create(controls, 'span', 'tinker-status');
	status.setAttribute('role', 'status');
	status.setAttribute('aria-live', 'polite');

	const terminalRegion = create(root, 'div', 'tinker-terminal');
	terminalRegion.setAttribute('aria-label', `Output of ${context.blockLabel}`);
	terminalRegion.hidden = true;

	const inputRow = create(root, 'div', 'tinker-input');
	const inputLabel = create(inputRow, 'span', 'tinker-input-label', 'Input');
	inputLabel.setAttribute('aria-hidden', 'true');
	const field = create(inputRow, 'input', 'tinker-input-field');
	field.type = 'text';
	field.placeholder = 'Type here, Enter to send, Ctrl+D to end input';
	field.setAttribute('aria-label', `Input for ${context.blockLabel}`);

	let surface: OutputSurface | null = null;
	const ensureSurface = (): OutputSurface => {
		if (!surface) {
			terminalRegion.hidden = false;
			surface = context.createSurface(terminalRegion);
		}
		return surface;
	};

	runButton.addEventListener('click', () => context.onRun());
	stopButton.addEventListener('click', () => void session.stop());
	clearButton.addEventListener('click', () => context.onClear());

	field.addEventListener('keydown', (event) => {
		if (event.key === 'Enter') {
			event.preventDefault();
			const line = field.value;
			field.value = '';
			session.sendInput(line);
		} else if (event.key === 'd' && event.ctrlKey) {
			event.preventDefault();
			session.endInput();
		} else if (event.key === 'Escape' || (event.key === 'c' && event.ctrlKey)) {
			event.preventDefault();
			void session.stop();
		}
	});

	const render = () => {
		const { state } = session;
		const running = state.kind === 'running';
		runButton.textContent =
			state.kind === 'idle' || state.kind === 'failed-to-start' ? 'Run' : 'Run again';
		runButton.hidden = running;
		stopButton.hidden = !running;
		clearButton.hidden = running || session.log.lines().length === 0;
		inputRow.hidden = !running;
		inputRow.classList.toggle(
			'tinker-waiting',
			state.kind === 'running' && state.waitingForInput,
		);
		status.textContent = describeState(state, context.isOlderCode());
		status.classList.toggle(
			'tinker-error',
			state.kind === 'failed' || state.kind === 'failed-to-start',
		);
	};

	const onEvent = (event: BlockEvent) => {
		if (event.kind === 'output') ensureSurface().write(event.stream, event.text);
		else if (event.kind === 'input') ensureSurface().write('input', `${event.text}\n`);
		else if (event.kind === 'cleared') surface?.clear();
		else if (event.kind === 'state' && event.state.kind === 'running') ensureSurface();
		render();
	};

	const unsubscribe = session.subscribe(onEvent);

	for (const line of session.log.lines()) {
		if (line.stream === 'input') continue;
		ensureSurface().write(line.stream, `${line.text}\n`);
	}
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
