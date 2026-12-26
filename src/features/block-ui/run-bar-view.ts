import type { BlockEvent, BlockSession } from '../block-session';
import type { OutputSurface } from '../terminal';
import { splitLines } from '../../text';
import { describeState } from './describe-state';
import { createIcon, type IconName } from './icons';

export interface RunBarContext {
	/** The document that will hold the bar. Popout windows have their own. */
	document: Document;
	session: BlockSession;
	/** The language word shown quietly in the bar, such as `java`. */
	language: string;
	/** Says what the block is, for screen readers: "block 2, java". */
	blockLabel: string;
	isOlderCode(): boolean;
	/** Shows a tooltip on hover. Called again with new words when a button is renamed. */
	setTooltip(element: HTMLElement, text: string): void;
	/**
	 * Keeps the app's own keys (Ctrl+D deletes a paragraph) away from the note while the output has focus.
	 * Returns the call that gives them back.
	 */
	holdKeys(): () => void;
	onRun(): void;
	onClear(): void;
	/** True when the block runs in the shared Java session of its note, so the session can be restarted. */
	canRestart(): boolean;
	/** Ends the Java session of the note and starts a new one. Its variables are lost. */
	onRestart(): void;
	createSurface(container: HTMLElement): OutputSurface;
}

export interface RunBar {
	element: HTMLElement;
	/** Moves focus to where the person types, or to the output when nothing runs. */
	focusOutput(): boolean;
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

let hintCount = 0;

const hintStart = 'Type your input. Enter sends a line. Ctrl+D ends the input.';
const stopHint = 'Ctrl+C stops the program.';
const interruptHint = 'Ctrl+C interrupts the program and keeps the variables.';

const caretKeys = new Set([
	'ArrowLeft',
	'ArrowRight',
	'ArrowUp',
	'ArrowDown',
	'Home',
	'End',
	'PageUp',
	'PageDown',
]);
/** With Ctrl these move the caret or select all on some systems. The caret never moves here. */
const caretLetters = new Set(['a', 'b', 'e', 'f', 'k', 'n', 'p', 'u']);

/** The strip under a block: buttons, status words and the terminal you type into. Plain DOM, no Obsidian. */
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
	const restart = iconButton('restart', 'Restart Java session', 'tinker-restart').button;
	restart.hidden = true;
	const runCount = create(controls, 'span', 'tinker-run-count');
	runCount.hidden = true;
	create(controls, 'span', 'tinker-language', context.language);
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

	// Takes the keys and paste for the terminal. The typed text is shown by the output surface.
	const field = create(terminalRegion, 'textarea', 'tinker-capture');
	field.rows = 1;
	field.disabled = true;
	field.setAttribute('autocomplete', 'off');
	field.setAttribute('autocapitalize', 'off');
	field.spellcheck = false;
	field.setAttribute('aria-label', `Input for ${context.blockLabel}`);
	const hint = create(
		terminalRegion,
		'span',
		'tinker-visually-hidden',
		`${hintStart} ${stopHint}`,
	);
	hint.id = `tinker-hint-${hintCount++}`;
	field.setAttribute('aria-describedby', hint.id);

	let surface: OutputSurface | null = null;
	let hasOutput = session.log.lines().length > 0;
	const ensureSurface = (): OutputSurface => {
		terminalRegion.hidden = false;
		surface ??= context.createSurface(terminalRegion);
		return surface;
	};
	const stop = () => session.stop().catch(() => undefined);
	// A block in a session is interrupted first, which keeps the variables. Stop ends the whole
	// session, so it is only for a program that ignored the interrupt.
	const interrupts = (): boolean => {
		const { state } = session;
		return session.canInterrupt && state.kind === 'running' && !state.interruptIgnored;
	};
	const interruptOrStop = () => {
		if (interrupts()) session.interrupt();
		else void stop();
	};

	runButton.addEventListener('click', () => context.onRun());
	stopButton.addEventListener('click', () => void stop());
	clearButton.addEventListener('click', () => context.onClear());
	restart.addEventListener('click', () => context.onRestart());

	const showDraft = () => surface?.setDraft(field.disabled ? null : field.value);
	const sendLine = (line: string) => session.sendInput(line);

	field.addEventListener('keydown', (event) => {
		if (event.isComposing || field.disabled) return;
		if (event.key === 'Enter') {
			event.preventDefault();
			const line = field.value;
			field.value = '';
			sendLine(line);
			showDraft();
		} else if (event.key.toLowerCase() === 'd' && event.ctrlKey) {
			event.preventDefault();
			session.endInput();
			render();
			// A disabled field drops focus. The output keeps it, so Ctrl+C still reaches the bar.
			surface?.focus();
		} else if (event.key === 'Escape') {
			event.preventDefault();
			field.blur();
		} else if (
			event.key.toLowerCase() === 'c' &&
			event.ctrlKey &&
			field.selectionStart === field.selectionEnd
		) {
			event.preventDefault();
			interruptOrStop();
		} else if (
			caretKeys.has(event.key) ||
			((event.ctrlKey || event.metaKey) && caretLetters.has(event.key.toLowerCase()))
		) {
			// The caret is always at the end of the line, so moving it would show nothing.
			event.preventDefault();
		}
	});

	const takeInput = () => {
		if (field.disabled) return;
		// Pasted text can hold several lines. Every complete line is sent, the rest stays typed.
		const parts = splitLines(field.value);
		if (parts.length > 1) {
			field.value = parts[parts.length - 1] ?? '';
			parts.slice(0, -1).forEach(sendLine);
		}
		showDraft();
	};
	field.addEventListener('input', takeInput);

	// Pasting while the output holds focus goes the same way as pasting into the field.
	terminalRegion.addEventListener('paste', (event) => {
		if (event.target === field || field.disabled) return;
		const text = event.clipboardData?.getData('text/plain') ?? '';
		event.preventDefault();
		field.value += text;
		takeInput();
	});

	// After a drag, or a Tab, the output holds focus. The program's keys still reach it from there.
	terminalRegion.addEventListener('keydown', (event) => {
		if (event.target === field) return;
		if (event.key === 'Escape') {
			event.preventDefault();
			(event.target as HTMLElement).blur();
			return;
		}
		// A selection inside the text field is not seen by the document, so the field is asked too.
		const selecting =
			context.document.getSelection()?.isCollapsed === false ||
			field.selectionStart !== field.selectionEnd;
		// AltGr reports Ctrl and Alt on some layouts, but it types a character, not a shortcut.
		const altGraph = event.getModifierState('AltGraph');
		const ctrl = event.ctrlKey && !altGraph;
		const alt = event.altKey && !altGraph;
		if (ctrl && event.key.toLowerCase() === 'c') {
			if (session.state.kind === 'running' && !selecting) {
				event.preventDefault();
				interruptOrStop();
			}
		} else if (ctrl && event.key.toLowerCase() === 'd') {
			if (session.inputOpen) {
				event.preventDefault();
				session.endInput();
				render();
			}
		} else if (!field.disabled && !ctrl && !event.metaKey && !alt) {
			if (event.key.length === 1 || event.key === 'Enter' || event.key === 'Backspace') {
				// Focus moving now would drop this key, so it is applied to the field here.
				event.preventDefault();
				field.focus();
				if (event.key === 'Enter') {
					const line = field.value;
					field.value = '';
					sendLine(line);
					showDraft();
				} else if (event.key === 'Backspace') {
					// Whole characters go, so an emoji is never left as half of a pair.
					field.value = Array.from(field.value).slice(0, -1).join('');
					showDraft();
				} else {
					field.value += event.key;
					takeInput();
				}
			}
		}
	});

	terminalRegion.addEventListener('mouseup', () => {
		if (field.disabled) return;
		if (context.document.getSelection()?.isCollapsed === false) return;
		field.focus();
	});

	let shownStatus = '';

	// While focus is anywhere in the output, the app's hotkeys must not edit the note.
	let releaseKeys: (() => void) | null = null;
	const letGoOfKeys = () => {
		releaseKeys?.();
		releaseKeys = null;
	};
	terminalRegion.addEventListener('focusin', () => {
		releaseKeys ??= context.holdKeys();
	});
	terminalRegion.addEventListener('focusout', (event) => {
		const next = event.relatedTarget;
		if (next instanceof Node && terminalRegion.contains(next)) return;
		letGoOfKeys();
	});

	const render = () => {
		const { state } = session;
		const running = state.kind === 'running';
		// A block that waits for its turn in a session can still be stopped, but is not run again.
		const active = running || state.kind === 'waiting';
		// With the input closed nothing can be typed, so the program is not waiting for the user.
		const waiting = state.kind === 'running' && state.waitingForInput && session.inputOpen;
		run.rename(state.kind === 'idle' || state.kind === 'failed-to-start' ? 'Run' : 'Run again');
		runButton.hidden = active;
		stopButton.hidden = !active;
		clearButton.hidden = active || !hasOutput;
		// Asked only when the block is idle, because the answer reads the whole note.
		restart.hidden = active || !context.canRestart();
		terminalRegion.classList.toggle('tinker-waiting', waiting);
		const hintText = `${hintStart} ${interrupts() ? interruptHint : stopHint}`;
		if (hint.textContent !== hintText) hint.textContent = hintText;
		const open = session.inputOpen;
		if (field.disabled === open) {
			field.disabled = !open;
			if (!open) field.value = '';
			showDraft();
		}
		const closed = running && !session.inputOpen ? ' · input closed' : '';
		const shownState =
			state.kind === 'running' && !waiting ? { ...state, waitingForInput: false } : state;
		// A running program, or one that waits for its turn, is of the code in the note. Checking means reading the whole note,
		// which must not happen for every chunk it prints.
		const older = active ? false : context.isOlderCode();
		const text = describeState(shownState, older) + closed;
		// The tick is only a picture, so a screen reader is told in words that the run worked.
		const worked = state.kind === 'finished' && !older;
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
		// Only a run of a session has a number. A block that runs on its own shows no count.
		const count =
			state.kind === 'finished' || state.kind === 'failed' || state.kind === 'interrupted'
				? state.runNumber
				: undefined;
		runCount.hidden = count === undefined;
		runCount.textContent = count === undefined ? '' : `run ${count}`;
		const failed = state.kind === 'failed' || state.kind === 'failed-to-start';
		status.classList.toggle('tinker-error', failed);
		const mark =
			state.kind === 'running'
				? waiting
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
			// Only the output changed. Pasting many lines must not render the bar for each one.
			return;
		} else if (event.kind === 'cleared') {
			hasOutput = false;
			// Removing a focused element sends no focusout in Chromium, so let go of the keys here.
			terminalRegion.querySelector<HTMLElement>(':focus')?.blur();
			letGoOfKeys();
			// A new surface picks up the current limits from the settings.
			surface?.dispose();
			surface = null;
			field.value = '';
			terminalRegion.hidden = true;
		} else if (event.kind === 'state' && event.state.kind === 'running') {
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
	// A line may have been shortened or saved without its end, so the terminal is told the colors
	// each stream really ends in, and what comes next is drawn in them.
	for (const stream of ['stdout', 'stderr'] as const) {
		const codes = session.log.endingStyleCodes(stream);
		if (codes !== '') ensureSurface().write(stream, `\u001b[0m${codes}`);
		// A code that was cut in two is finished by what the program writes next.
		const unfinished = session.log.unfinishedEscapeOf(stream);
		if (unfinished !== '') ensureSurface().write(stream, unfinished);
	}
	render();

	return {
		element: root,
		focusOutput() {
			const target = !field.disabled
				? field
				: terminalRegion.querySelector<HTMLElement>('.tinker-output');
			target?.focus();
			return target !== null && target.ownerDocument.activeElement === target;
		},
		dispose() {
			letGoOfKeys();
			unsubscribe();
			surface?.dispose();
			surface = null;
		},
	};
}
