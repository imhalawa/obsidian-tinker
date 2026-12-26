// @vitest-environment happy-dom
import type { OutputSurface } from '../../../src/features/terminal';
import { describe, expect, it, vi } from 'vitest';
import { BlockSession, type Scheduler } from '../../../src/features/block-session';
import { createRunBar, type RunBarContext } from '../../../src/features/block-ui';
import type { RunHandle, RunListeners, RunRequest, RunResult } from '../../../src/features/runner';

function setup(
	options: { olderCode?: boolean; restartable?: boolean; interruptible?: boolean } = {},
) {
	let olderChecks = 0;
	const written: string[] = [];
	let cleared = 0;
	let focused = 0;
	let surfaceCount = 0;
	const drafts: (string | null)[] = [];
	const surface: OutputSurface = {
		setDraft: (text) => void drafts.push(text),
		write: (stream, text) => written.push(`${stream}:${text}`),
		clear: () => void cleared++,
		focus: () => void focused++,
		dispose: () => undefined,
	};
	const tooltips = new Map<Element, string>();
	let tooltipCalls = 0;
	let timer: (() => void) | null = null;
	const scheduler: Scheduler = {
		now: () => 0,
		setTimer: (task) => {
			timer = task;
			return 1;
		},
		clearTimer: () => {
			timer = null;
		},
	};
	let listeners: RunListeners = { onOutput: () => undefined };
	let finish: (result: RunResult) => void = () => undefined;
	const inputs: string[] = [];
	const calls = { stop: 0, end: 0, run: 0, clear: 0, restart: 0, interrupt: 0 };
	const keys = { held: 0, released: 0 };
	const session = new BlockSession({
		start: (_request, given) => {
			listeners = given;
			const handle: RunHandle = {
				workDirectory: '/x',
				result: new Promise((resolve) => (finish = resolve)),
				writeInput: (text) => inputs.push(text),
				closeInput: () => void calls.end++,
				stop: () => {
					calls.stop++;
					return Promise.resolve();
				},
				...(options.interruptible ? { interrupt: () => void calls.interrupt++ } : {}),
			};
			return handle;
		},
		scheduler,
		waitingAfterMilliseconds: 400,
		maxLines: 100,
	});
	const request: RunRequest = {
		entry: { key: 'java', command: 'java {file}', extension: 'java' },
		code: 'x',
		workingDirectory: '/w',
		tempRoot: '/t',
	};
	const context: RunBarContext = {
		document,
		session,
		language: 'java',
		blockLabel: 'block 2, java',
		isOlderCode: () => {
			olderChecks++;
			return options.olderCode ?? false;
		},
		canRestart: () => options.restartable ?? false,
		onRestart: () => void calls.restart++,
		setTooltip: (element, text) => {
			tooltips.set(element, text);
			tooltipCalls++;
		},
		holdKeys: () => {
			keys.held++;
			return () => void keys.released++;
		},
		onRun: () => {
			calls.run++;
			session.run(request);
		},
		onClear: () => {
			calls.clear++;
			session.clear();
		},
		createSurface: () => {
			surfaceCount++;
			return surface;
		},
	};
	const bar = createRunBar(context);
	document.body.append(bar.element);
	const button = (name: string) =>
		[...bar.element.querySelectorAll('button')].find(
			(candidate) => candidate.getAttribute('aria-label') === name && !candidate.hidden,
		) ?? null;
	const input = () => {
		const field = bar.element.querySelector<HTMLTextAreaElement>('textarea.tinker-capture');
		return field && !field.disabled ? field : null;
	};
	const status = () => bar.element.querySelector('[role="status"]')?.textContent;
	return {
		bar,
		context,
		session,
		written,
		drafts,
		tooltips,
		tooltipCalls: () => tooltipCalls,
		focused: () => focused,
		calls,
		keys,
		inputs,
		button,
		input,
		status,
		surfaceCount: () => surfaceCount,
		olderChecks: () => olderChecks,
		cleared: () => cleared,
		fireTimer: () => timer?.(),
		print: (text: string) => listeners.onOutput('stdout', text),
		ignoreInterrupt: () => listeners.onInterruptIgnored?.(),
		waitForTurn: (waiting: boolean) => listeners.onWaitingForTurn?.(waiting),
		end: async (result: RunResult) => {
			finish(result);
			await session.settled();
		},
	};
}

const key = (target: HTMLElement, init: KeyboardEventInit) =>
	target.dispatchEvent(
		new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }),
	);

describe('run bar', () => {
	it('shows a Run button and the ready state before the first run', () => {
		const { button, status, bar } = setup();
		expect(button('Run')).not.toBeNull();
		expect(button('Stop')).toBeNull();
		expect(status()).toBe('');
		expect(bar.element.getAttribute('aria-label')).toBe('Run bar for block 2, java');
	});

	it('uses icon buttons with a name and no text', () => {
		const { bar, button } = setup();
		const run = button('Run');
		expect(run?.textContent).toBe('');
		expect(run?.querySelector('svg')).not.toBeNull();
		for (const candidate of bar.element.querySelectorAll('button'))
			expect(candidate.getAttribute('aria-label')).toBeTruthy();
	});

	it('shows a tooltip with the name of each button, and renames it with the button', async () => {
		const { button, tooltips, end, print } = setup();
		const run = button('Run');
		expect(tooltips.get(run as Element)).toBe('Run');
		run?.click();
		print('x\n');
		await end({ kind: 'exited', exitCode: 0, signal: null, durationMs: 1 });
		expect(tooltips.get(button('Run again') as Element)).toBe('Run again');
		expect(tooltips.get(button('Clear output') as Element)).toBe('Clear output');
	});

	it('does not set a tooltip again while the button keeps its name', () => {
		const { button, tooltipCalls, print } = setup();
		button('Run')?.click();
		const before = tooltipCalls();
		print('a\n');
		print('b\n');
		expect(tooltipCalls()).toBe(before);
	});

	it('shows the color of cut lines when the output is shown again', () => {
		const first = setup();
		first.button('Run')?.click();
		first.session.log.write('stdout', `${String.fromCharCode(27)}[32mgreen\n`);
		first.session.log.write('stdout', 'x\n'.repeat(150));
		const before = first.written.length;
		createRunBar({ ...first.context, session: first.session });
		expect(first.written.slice(before)[0]).toBe('stdout:\u001b[32mx\n');
	});

	it('shows the terminal for a session that is already running', () => {
		const first = setup();
		first.button('Run')?.click();
		const second = createRunBar({ ...first.context, session: first.session });
		expect(second.element.querySelector('.tinker-terminal')?.hasAttribute('hidden')).toBe(
			false,
		);
	});

	it.each([['Run', 'none']])('marks the idle state as %s', (_label, mark) => {
		expect(setup().bar.element.querySelector('.tinker-mark')?.className).toContain(mark);
	});

	it('marks running, waiting, finished and failed', async () => {
		const { button, bar, fireTimer, print, end } = setup();
		const mark = () => bar.element.querySelector('.tinker-mark');
		button('Run')?.click();
		expect(mark()?.className).toContain('tinker-mark-running');
		print('Name? ');
		fireTimer();
		expect(mark()?.className).toContain('tinker-mark-waiting');
		await end({ kind: 'exited', exitCode: 0, signal: null, durationMs: 1 });
		expect(mark()?.className).toContain('tinker-mark-ok');
		expect(mark()?.querySelector('svg')).not.toBeNull();
		button('Run again')?.click();
		await end({ kind: 'exited', exitCode: 2, signal: null, durationMs: 1 });
		expect(mark()?.className).toContain('tinker-mark-error');
	});

	it('shows an interrupted run in the neutral style, not as an error', async () => {
		const { button, bar, status, end } = setup();
		button('Run')?.click();
		await end({ kind: 'interrupted', durationMs: 3200, runNumber: 4 });
		expect(status()).toBe('Interrupted · 3.2 s');
		expect(bar.element.querySelector('.tinker-run-count')?.textContent).toBe('run 4');
		expect(bar.element.querySelector('.tinker-status')?.classList).not.toContain(
			'tinker-error',
		);
		expect(bar.element.querySelector('.tinker-mark')?.className).toContain('tinker-mark-none');
	});

	it('does not create the terminal before there is output', () => {
		expect(setup().surfaceCount()).toBe(0);
	});

	it('runs the block when Run is pressed', () => {
		const { button, calls } = setup();
		button('Run')?.click();
		expect(calls.run).toBe(1);
	});

	it('shows Stop and the input line while running, and hides Run', () => {
		const { button, input } = setup();
		button('Run')?.click();
		expect(button('Stop')).not.toBeNull();
		expect(button('Run')).toBeNull();
		expect(input()).not.toBeNull();
	});

	it('offers Stop, not Run or Clear, while the block waits for its turn', () => {
		const { button, status, waitForTurn, print } = setup();
		button('Run')?.click();
		print('old\n');
		waitForTurn(true);
		expect(status()).toBe('Waiting for the block before it');
		expect(button('Stop')).not.toBeNull();
		expect(button('Run')).toBeNull();
		expect(button('Clear output')).toBeNull();
	});

	it('stops the block that waits for its turn when Stop is pressed', () => {
		const { button, calls, waitForTurn } = setup();
		button('Run')?.click();
		waitForTurn(true);
		button('Stop')?.click();
		expect(calls.stop).toBe(1);
	});

	it('does not call the output old while the block waits for its turn', () => {
		const { button, status, waitForTurn } = setup({ olderCode: true });
		button('Run')?.click();
		waitForTurn(true);
		expect(status()).toBe('Waiting for the block before it');
	});

	it('stops the program when Stop is pressed', () => {
		const { button, calls } = setup();
		button('Run')?.click();
		button('Stop')?.click();
		expect(calls.stop).toBe(1);
	});

	it('creates the terminal when the run starts and writes output to it', () => {
		const { button, print, written, surfaceCount } = setup();
		button('Run')?.click();
		print('hello\n');
		expect(surfaceCount()).toBe(1);
		expect(written).toEqual(['stdout:hello\n']);
	});

	it('shows the result and Run again after the program ends', async () => {
		const { button, status, input, end } = setup();
		button('Run')?.click();
		await end({ kind: 'exited', exitCode: 0, signal: null, durationMs: 400 });
		expect(status()).toBe('Finished in 0.4 s');
		expect(button('Run again')).not.toBeNull();
		expect(input()).toBeNull();
	});

	it('does not look for older code while a program prints', () => {
		const { button, print, olderChecks } = setup();
		button('Run')?.click();
		const before = olderChecks();
		for (let line = 0; line < 100; line++) print(`line ${line}\n`);
		// Looking means reading the whole note again, so it must not happen for each chunk.
		expect(olderChecks()).toBe(before);
	});

	it('shows older-code output with a warning', () => {
		const bar = setup({ olderCode: true });
		bar.session.restore({
			lines: [{ stream: 'stdout', text: 'old' }],
			exitCode: 0,
			durationMs: 100,
		});
		expect(bar.status()).toBe('Output is from older code. 0.1 s');
	});

	it('shows saved output in the terminal when the bar is created over a restored session', () => {
		const written: string[] = [];
		const session = new BlockSession({
			start: () => {
				throw new Error('not used');
			},
			scheduler: { now: () => 0, setTimer: () => 1, clearTimer: () => undefined },
			waitingAfterMilliseconds: 400,
			maxLines: 10,
		});
		session.restore({
			lines: [
				{ stream: 'stdout', text: 'one' },
				{ stream: 'stderr', text: 'two' },
			],
			exitCode: 0,
			durationMs: 1,
		});
		createRunBar({
			document,
			session,
			language: 'x',
			blockLabel: 'b',
			isOlderCode: () => false,
			setTooltip: () => undefined,
			holdKeys: () => () => undefined,
			onRun: () => undefined,
			onClear: () => undefined,
			canRestart: () => false,
			onRestart: () => undefined,
			createSurface: () => ({
				setDraft: () => undefined,
				write: (stream, text) => written.push(`${stream}:${text}`),
				clear: () => undefined,
				focus: () => undefined,
				dispose: () => undefined,
			}),
		});
		expect(written).toEqual(['stdout:one\n', 'stderr:two\n']);
	});

	it('hands the colors of the stream to the terminal after showing saved output', () => {
		const written: string[] = [];
		const session = new BlockSession({
			start: () => {
				throw new Error('not used');
			},
			scheduler: { now: () => 0, setTimer: () => 1, clearTimer: () => undefined },
			waitingAfterMilliseconds: 400,
			maxLines: 10,
		});
		session.restore({
			lines: [{ stream: 'stdout', text: '\u001b[31mone' }],
			exitCode: 0,
			durationMs: 1,
		});
		createRunBar({
			document,
			session,
			language: 'x',
			blockLabel: 'b',
			isOlderCode: () => false,
			setTooltip: () => undefined,
			onRun: () => undefined,
			onClear: () => undefined,
			canRestart: () => false,
			onRestart: () => undefined,
			holdKeys: () => () => undefined,
			createSurface: () => ({
				setDraft: () => undefined,
				write: (stream, text) => written.push(`${stream}:${text}`),
				clear: () => undefined,
				focus: () => undefined,
				dispose: () => undefined,
			}),
		});
		expect(written.at(-1)).toBe('stdout:\u001b[0m\u001b[31m');
	});

	it('hands over a color code the stream has not finished', () => {
		const written: string[] = [];
		const session = new BlockSession({
			start: () => {
				throw new Error('not used');
			},
			scheduler: { now: () => 0, setTimer: () => 1, clearTimer: () => undefined },
			waitingAfterMilliseconds: 400,
			maxLines: 10,
		});
		session.log.write('stdout', 'a\u001b[3');
		createRunBar({
			document,
			session,
			language: 'x',
			blockLabel: 'b',
			isOlderCode: () => false,
			setTooltip: () => undefined,
			onRun: () => undefined,
			onClear: () => undefined,
			canRestart: () => false,
			onRestart: () => undefined,
			holdKeys: () => () => undefined,
			createSurface: () => ({
				setDraft: () => undefined,
				write: (stream, text) => written.push(`${stream}:${text}`),
				clear: () => undefined,
				focus: () => undefined,
				dispose: () => undefined,
			}),
		});
		expect(written.at(-1)).toBe('stdout:\u001b[3');
	});

	it('offers Clear when there is output and not while running', async () => {
		const { button, print, end, calls, surfaceCount } = setup();
		expect(button('Clear output')).toBeNull();
		button('Run')?.click();
		print('x\n');
		expect(button('Clear output')).toBeNull();
		await end({ kind: 'exited', exitCode: 0, signal: null, durationMs: 1 });
		button('Clear output')?.click();
		expect(calls.clear).toBe(1);
		button('Run')?.click();
		// The terminal is built again, so it uses the current limits from the settings.
		expect(surfaceCount()).toBe(2);
	});

	it('marks the terminal when the program seems to wait for input', () => {
		const { button, print, bar, fireTimer } = setup();
		button('Run')?.click();
		print('name? ');
		const box = () => bar.element.querySelector('.tinker-terminal');
		expect(box()?.classList.contains('tinker-waiting')).toBe(false);
		fireTimer();
		expect(box()?.classList.contains('tinker-waiting')).toBe(true);
	});

	it('sends a typed line on Enter and clears the field', () => {
		const { button, input, inputs } = setup();
		button('Run')?.click();
		const field = input() as HTMLTextAreaElement;
		field.value = 'Mo';
		key(field, { key: 'Enter' });
		expect(inputs).toEqual(['Mo\n']);
		expect(field.value).toBe('');
	});

	it('shows what is being typed at the end of the output', () => {
		const { button, input, drafts } = setup();
		button('Run')?.click();
		const field = input() as HTMLTextAreaElement;
		field.value = 'Mo';
		field.dispatchEvent(new Event('input', { bubbles: true }));
		expect(drafts.at(-1)).toBe('Mo');
		key(field, { key: 'Enter' });
		expect(drafts.at(-1)).toBe('');
	});

	it('sends every complete line of a pasted text and keeps the rest as a draft', () => {
		const { button, input, inputs, drafts } = setup();
		button('Run')?.click();
		const field = input() as HTMLTextAreaElement;
		field.value = 'a\r\nb\nc';
		field.dispatchEvent(new Event('input', { bubbles: true }));
		expect(inputs).toEqual(['a\n', 'b\n']);
		expect(field.value).toBe('c');
		expect(drafts.at(-1)).toBe('c');
	});

	it('keeps the caret at the end, so arrow keys do nothing', () => {
		const { button, input } = setup();
		button('Run')?.click();
		const field = input() as HTMLTextAreaElement;
		const event = new KeyboardEvent('keydown', {
			key: 'ArrowLeft',
			bubbles: true,
			cancelable: true,
		});
		field.dispatchEvent(event);
		expect(event.defaultPrevented).toBe(true);
	});

	it('gives focus to the input when the output is clicked and nothing is selected', () => {
		const { button, input, bar } = setup();
		button('Run')?.click();
		bar.element
			.querySelector('.tinker-terminal')
			?.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
		expect(document.activeElement).toBe(input());
	});

	it('does not offer typing when the program has ended', async () => {
		const { button, input, end } = setup();
		button('Run')?.click();
		await end({ kind: 'exited', exitCode: 0, signal: null, durationMs: 1 });
		expect(input()).toBeNull();
	});

	it('removes a whole emoji with Backspace from the output', () => {
		const { button, bar, input } = setup();
		button('Run')?.click();
		const field = input() as HTMLTextAreaElement;
		field.value = 'a😀';
		const output = document.createElement('div');
		bar.element.querySelector('.tinker-terminal')?.append(output);
		output.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true }));
		expect(field.value).toBe('a');
	});

	it('says that input is closed after Ctrl+D', () => {
		const { button, input, status } = setup();
		button('Run')?.click();
		key(input() as HTMLTextAreaElement, { key: 'd', ctrlKey: true });
		expect(status()).toBe('Running · input closed');
	});

	it('does not look like waiting for input once the input is closed', () => {
		const { button, input, print, bar, status, fireTimer } = setup();
		button('Run')?.click();
		key(input() as HTMLTextAreaElement, { key: 'd', ctrlKey: true });
		print('name? ');
		fireTimer();
		expect(
			bar.element.querySelector('.tinker-terminal')?.classList.contains('tinker-waiting'),
		).toBe(false);
		expect(status()).toBe('Running · input closed');
	});

	it('closes the input of a second bar for the same session', () => {
		const first = setup();
		first.button('Run')?.click();
		const second = createRunBar({ ...first.context, session: first.session });
		document.body.append(second.element);
		const other = second.element.querySelector<HTMLTextAreaElement>('textarea');
		expect(other?.disabled).toBe(false);
		key(first.input() as HTMLTextAreaElement, { key: 'd', ctrlKey: true });
		expect(other?.disabled).toBe(true);
	});

	it.each(['Home', 'End', 'PageUp', 'PageDown'])(
		'blocks %s, as the caret stays at the end',
		(name) => {
			const { button, input } = setup();
			button('Run')?.click();
			const event = new KeyboardEvent('keydown', {
				key: name,
				bubbles: true,
				cancelable: true,
			});
			input()?.dispatchEvent(event);
			expect(event.defaultPrevented).toBe(true);
		},
	);

	it('blocks Ctrl+A, which would select text nobody can see', () => {
		const { button, input } = setup();
		button('Run')?.click();
		const event = new KeyboardEvent('keydown', {
			key: 'a',
			ctrlKey: true,
			bubbles: true,
			cancelable: true,
		});
		input()?.dispatchEvent(event);
		expect(event.defaultPrevented).toBe(true);
	});

	it('forwards typing from the output to the input field', () => {
		const { button, input, bar } = setup();
		button('Run')?.click();
		const output = document.createElement('div');
		output.tabIndex = 0;
		bar.element.querySelector('.tinker-terminal')?.append(output);
		const press = new KeyboardEvent('keydown', { key: 'a', bubbles: true, cancelable: true });
		output.dispatchEvent(press);
		expect(document.activeElement).toBe(input());
		// The first key is not lost.
		expect(input()?.value).toBe('a');
		expect(press.defaultPrevented).toBe(true);
	});

	it('forwards a character typed with AltGr from the output', () => {
		const { button, input, bar } = setup();
		button('Run')?.click();
		const output = document.createElement('div');
		output.tabIndex = 0;
		bar.element.querySelector('.tinker-terminal')?.append(output);
		// On some layouts AltGr reports both Ctrl and Alt.
		const press = new KeyboardEvent('keydown', {
			key: '@',
			ctrlKey: true,
			altKey: true,
			modifierAltGraph: true,
			bubbles: true,
			cancelable: true,
		});
		output.dispatchEvent(press);
		expect(input()?.value).toBe('@');
	});

	it('copies, and does not stop, on Ctrl+C with text selected in the input field', () => {
		const { button, input, calls } = setup();
		button('Run')?.click();
		const field = input() as HTMLTextAreaElement;
		field.value = 'hello';
		field.setSelectionRange(0, 5);
		// Browsers do not report a selection inside a text field to the document.
		const selection = vi
			.spyOn(document, 'getSelection')
			.mockReturnValue({ isCollapsed: true } as Selection);
		const notPrevented = key(field, { key: 'c', ctrlKey: true });
		expect(calls.stop).toBe(0);
		expect(notPrevented).toBe(true);
		selection.mockRestore();
	});

	it('stops the program on Ctrl+C in the output when nothing is selected', () => {
		const { button, bar, calls } = setup();
		button('Run')?.click();
		const output = document.createElement('div');
		bar.element.querySelector('.tinker-terminal')?.append(output);
		output.dispatchEvent(
			new KeyboardEvent('keydown', {
				key: 'c',
				ctrlKey: true,
				bubbles: true,
				cancelable: true,
			}),
		);
		expect(calls.stop).toBe(1);
	});

	it('stops the program on Ctrl+C in the output even after the input was ended', () => {
		const { button, input, bar, calls } = setup();
		button('Run')?.click();
		key(input() as HTMLTextAreaElement, { key: 'd', ctrlKey: true });
		const output = document.createElement('div');
		bar.element.querySelector('.tinker-terminal')?.append(output);
		output.dispatchEvent(
			new KeyboardEvent('keydown', {
				key: 'c',
				ctrlKey: true,
				bubbles: true,
				cancelable: true,
			}),
		);
		expect(calls.stop).toBe(1);
	});

	it('stops on Ctrl+C in the output even with Caps Lock on', () => {
		const { button, bar, calls } = setup();
		button('Run')?.click();
		const output = document.createElement('div');
		bar.element.querySelector('.tinker-terminal')?.append(output);
		output.dispatchEvent(
			new KeyboardEvent('keydown', {
				key: 'C',
				ctrlKey: true,
				bubbles: true,
				cancelable: true,
			}),
		);
		expect(calls.stop).toBe(1);
	});

	it('ends the input on Ctrl+D in the output', () => {
		const { button, bar, calls } = setup();
		button('Run')?.click();
		const output = document.createElement('div');
		bar.element.querySelector('.tinker-terminal')?.append(output);
		output.dispatchEvent(
			new KeyboardEvent('keydown', {
				key: 'd',
				ctrlKey: true,
				bubbles: true,
				cancelable: true,
			}),
		);
		expect(calls.end).toBe(1);
	});

	it('moves focus to the output after Ctrl+D so Ctrl+C still works', () => {
		const { button, input, focused } = setup();
		button('Run')?.click();
		const before = focused();
		key(input() as HTMLTextAreaElement, { key: 'd', ctrlKey: true });
		expect(focused()).toBe(before + 1);
	});

	it('sends pasted text from the output like typed text', () => {
		const { button, bar, inputs } = setup();
		button('Run')?.click();
		const output = document.createElement('div');
		bar.element.querySelector('.tinker-terminal')?.append(output);
		const paste = new Event('paste', { bubbles: true, cancelable: true });
		Object.defineProperty(paste, 'clipboardData', {
			value: { getData: () => 'one\ntwo\n' },
		});
		output.dispatchEvent(paste);
		expect(inputs).toEqual(['one\n', 'two\n']);
		expect(paste.defaultPrevented).toBe(true);
	});

	it('leaves the output on Escape', () => {
		const { button, bar } = setup();
		button('Run')?.click();
		const output = document.createElement('div');
		output.tabIndex = 0;
		bar.element.querySelector('.tinker-terminal')?.append(output);
		output.focus();
		output.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
		expect(document.activeElement).not.toBe(output);
	});

	it('does not render the bar again for each pasted line', () => {
		const { button, input, bar } = setup();
		button('Run')?.click();
		const observer = new MutationObserver(() => undefined);
		observer.observe(bar.element.querySelector('.tinker-controls') as Node, {
			subtree: true,
			childList: true,
			characterData: true,
			attributes: true,
		});
		const field = input() as HTMLTextAreaElement;
		field.value = 'a\nb\nc\n';
		field.dispatchEvent(new Event('input', { bubbles: true }));
		expect(observer.takeRecords()).toHaveLength(0);
	});

	it('echoes the typed line in the terminal', () => {
		const { button, input, written, print } = setup();
		button('Run')?.click();
		print('name? ');
		const field = input() as HTMLTextAreaElement;
		field.value = 'Mo';
		key(field, { key: 'Enter' });
		expect(written).toEqual(['stdout:name? ', 'input:Mo\n']);
	});

	it('ends the input on Ctrl+D', () => {
		const { button, input, calls } = setup();
		button('Run')?.click();
		key(input() as HTMLTextAreaElement, { key: 'd', ctrlKey: true });
		expect(calls.end).toBe(1);
	});

	it('stops the program on Ctrl+C in the input line', () => {
		const { button, input, calls } = setup();
		button('Run')?.click();
		key(input() as HTMLTextAreaElement, { key: 'c', ctrlKey: true });
		expect(calls.stop).toBe(1);
	});

	it('leaves the input line on Escape without stopping', () => {
		const { button, input, calls } = setup();
		button('Run')?.click();
		const field = input() as HTMLTextAreaElement;
		field.focus();
		key(field, { key: 'Escape' });
		expect(calls.stop).toBe(0);
		expect(document.activeElement).not.toBe(field);
	});

	it('copies instead of stopping when text is selected', () => {
		const { button, input, calls } = setup();
		button('Run')?.click();
		const field = input() as HTMLTextAreaElement;
		field.value = 'abc';
		field.setSelectionRange(0, 3);
		key(field, { key: 'c', ctrlKey: true });
		expect(calls.stop).toBe(0);
	});

	it('does not send a line while an input method is composing', () => {
		const { button, input, inputs } = setup();
		button('Run')?.click();
		const field = input() as HTMLTextAreaElement;
		field.value = 'に';
		key(field, { key: 'Enter', isComposing: true });
		expect(inputs).toEqual([]);
		expect(field.value).toBe('に');
	});

	it('closes the input field after Ctrl+D and opens it on the next run', async () => {
		const { button, input, end } = setup();
		button('Run')?.click();
		const field = input() as HTMLTextAreaElement;
		key(field, { key: 'd', ctrlKey: true });
		expect(field.disabled).toBe(true);
		await end({ kind: 'exited', exitCode: 0, signal: null, durationMs: 1 });
		button('Run again')?.click();
		expect(field.disabled).toBe(false);
	});

	it('hides the terminal again when cleared', async () => {
		const { button, print, end, bar } = setup();
		button('Run')?.click();
		print('x\n');
		await end({ kind: 'exited', exitCode: 0, signal: null, durationMs: 1 });
		button('Clear output')?.click();
		expect(bar.element.querySelector<HTMLElement>('.tinker-terminal')?.hidden).toBe(true);
	});

	it('labels the input and the status for screen readers', () => {
		const { button, input, status, bar } = setup();
		button('Run')?.click();
		expect(input()?.getAttribute('aria-label')).toBe('Input for block 2, java');
		expect(bar.element.querySelector('[role="status"]')?.getAttribute('aria-live')).toBe(
			'polite',
		);
		expect(status()).toBe('Running');
	});

	it('stops listening to the session after dispose', () => {
		const { bar, print, surfaceCount, button, written } = setup();
		button('Run')?.click();
		bar.dispose();
		const before = written.length;
		print('late\n');
		expect(written.length).toBe(before);
		expect(surfaceCount()).toBe(1);
	});

	describe('keys stay in the output', () => {
		const focusIn = (target: HTMLElement) =>
			target.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
		const focusOut = (target: HTMLElement, relatedTarget: HTMLElement | null) =>
			target.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget }));
		const running = () => {
			const test = setup();
			test.session.run({
				entry: { key: 'java', command: 'java {file}', extension: 'java' },
				code: 'x',
				workingDirectory: '/w',
				tempRoot: '/t',
			});
			const field = test.input();
			if (!field) throw new Error('no input');
			return { ...test, field };
		};

		it('holds the app keys when focus enters the output', () => {
			const { field, keys } = running();
			focusIn(field);
			expect(keys).toEqual({ held: 1, released: 0 });
		});

		it('holds the keys once while focus moves inside the output', () => {
			const { field, bar, keys } = running();
			const output = bar.element.querySelector<HTMLElement>('.tinker-terminal');
			if (!output) throw new Error('no terminal');
			focusIn(field);
			focusOut(field, output);
			focusIn(output);
			expect(keys).toEqual({ held: 1, released: 0 });
		});

		it('releases the keys when focus leaves the output', () => {
			const { field, keys } = running();
			focusIn(field);
			focusOut(field, null);
			expect(keys).toEqual({ held: 1, released: 1 });
		});

		it('releases the keys when focus goes to a button of the bar', () => {
			const { field, keys, bar } = running();
			const stop = bar.element.querySelector<HTMLElement>('.tinker-stop');
			if (!stop) throw new Error('no stop');
			focusIn(field);
			focusOut(field, stop);
			expect(keys.released).toBe(1);
		});

		it('releases the keys when the bar is removed while it has focus', () => {
			const { field, bar, keys } = running();
			focusIn(field);
			bar.dispose();
			expect(keys).toEqual({ held: 1, released: 1 });
		});

		it('releases the keys when another view clears the output while it has focus', async () => {
			const { field, session, end, keys } = running();
			focusIn(field);
			await end({ kind: 'exited', exitCode: 0, signal: null, durationMs: 1 });
			session.clear();
			expect(keys).toEqual({ held: 1, released: 1 });
		});

		it('releases nothing when the bar is removed without focus', () => {
			const { bar, keys } = running();
			bar.dispose();
			expect(keys).toEqual({ held: 0, released: 0 });
		});

		it('holds the keys again after they were released', () => {
			const { field, keys } = running();
			focusIn(field);
			focusOut(field, null);
			focusIn(field);
			expect(keys).toEqual({ held: 2, released: 1 });
		});
	});
});

describe('run bar run counter', () => {
	const exited = (runNumber?: number, exitCode = 0): RunResult => ({
		kind: 'exited',
		exitCode,
		signal: null,
		durationMs: 1400,
		...(runNumber === undefined ? {} : { runNumber }),
	});
	const chip = (bar: { element: HTMLElement }) =>
		bar.element.querySelector<HTMLElement>('.tinker-run-count');

	it('shows "run 3" after the third run of a session finished', async () => {
		const { button, bar, end } = setup();
		button('Run')?.click();
		await end(exited(3));
		expect(chip(bar)?.hidden).toBe(false);
		expect(chip(bar)?.textContent).toBe('run 3');
	});

	it('shows the count after a run of a session failed', async () => {
		const { button, bar, end } = setup();
		button('Run')?.click();
		await end(exited(4, 1));
		expect(chip(bar)?.textContent).toBe('run 4');
	});

	it('shows no count for a block that runs on its own', async () => {
		const { button, bar, end } = setup();
		button('Run')?.click();
		await end(exited());
		expect(chip(bar)?.hidden).toBe(true);
	});

	it('hides the count while the block runs again', async () => {
		const { button, bar, end } = setup();
		button('Run')?.click();
		await end(exited(3));
		button('Run again')?.click();
		expect(chip(bar)?.hidden).toBe(true);
	});

	it('says the run worked in words for a screen reader, without the count in the status', async () => {
		const { button, status, end } = setup();
		button('Run')?.click();
		await end(exited(3));
		expect(status()).toBe('Finished in 1.4 s');
	});
});

describe('run bar restart button', () => {
	const finished: RunResult = {
		kind: 'exited',
		exitCode: 0,
		signal: null,
		durationMs: 1400,
		runNumber: 3,
	};

	it('shows a Restart Java session button after a session run finished', async () => {
		const { button, end } = setup({ restartable: true });
		button('Run')?.click();
		await end(finished);
		expect(button('Restart Java session')).not.toBeNull();
	});

	it('hides the Restart button while the block runs or waits', () => {
		const { button, waitForTurn } = setup({ restartable: true });
		button('Run')?.click();
		expect(button('Restart Java session')).toBeNull();
		waitForTurn(true);
		expect(button('Restart Java session')).toBeNull();
	});

	it('has no Restart button on a block that does not run in the session', async () => {
		const { button, end } = setup({ restartable: false });
		button('Run')?.click();
		await end(finished);
		expect(button('Restart Java session')).toBeNull();
	});

	it('restarts the session when the Restart button is clicked', async () => {
		const { button, end, calls } = setup({ restartable: true });
		button('Run')?.click();
		await end(finished);
		button('Restart Java session')?.click();
		expect(calls.restart).toBe(1);
	});
});

describe('run bar Ctrl+C in a session', () => {
	const ctrlC = (target: HTMLElement) => key(target, { key: 'c', ctrlKey: true });
	const outputOf = (bar: { element: HTMLElement }) => {
		const output = document.createElement('div');
		bar.element.querySelector('.tinker-terminal')?.append(output);
		return output;
	};

	it('interrupts, and keeps the variables, on Ctrl+C in the input line', () => {
		const { button, input, calls } = setup({ interruptible: true });
		button('Run')?.click();
		ctrlC(input() as HTMLTextAreaElement);
		expect(calls).toMatchObject({ interrupt: 1, stop: 0 });
	});

	it('interrupts on Ctrl+C in the output', () => {
		const { button, bar, calls } = setup({ interruptible: true });
		button('Run')?.click();
		ctrlC(outputOf(bar));
		expect(calls).toMatchObject({ interrupt: 1, stop: 0 });
	});

	it('stops on Ctrl+C in the input line once the interrupt was ignored', () => {
		const { button, input, calls, ignoreInterrupt } = setup({ interruptible: true });
		button('Run')?.click();
		ignoreInterrupt();
		ctrlC(input() as HTMLTextAreaElement);
		expect(calls).toMatchObject({ interrupt: 0, stop: 1 });
	});

	it('stops on Ctrl+C in the output once the interrupt was ignored', () => {
		const { button, bar, calls, ignoreInterrupt } = setup({ interruptible: true });
		button('Run')?.click();
		ignoreInterrupt();
		ctrlC(outputOf(bar));
		expect(calls).toMatchObject({ interrupt: 0, stop: 1 });
	});

	it('keeps Escape in the input line as leaving it, without interrupting', () => {
		const { button, input, calls } = setup({ interruptible: true });
		button('Run')?.click();
		key(input() as HTMLTextAreaElement, { key: 'Escape' });
		expect(calls).toMatchObject({ interrupt: 0, stop: 0 });
	});

	it('tells in the hint that Ctrl+C interrupts', () => {
		const { button, bar } = setup({ interruptible: true });
		button('Run')?.click();
		expect(bar.element.querySelector('.tinker-visually-hidden')?.textContent).toContain(
			'Ctrl+C interrupts the program',
		);
	});
});
