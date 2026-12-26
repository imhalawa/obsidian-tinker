// @vitest-environment happy-dom
import type { OutputSurface } from '../../../src/features/terminal';
import { describe, expect, it } from 'vitest';
import { BlockSession, type Scheduler } from '../../../src/features/block-session';
import { createRunBar, type RunBarContext } from '../../../src/features/block-ui';
import type { RunHandle, RunListeners, RunRequest, RunResult } from '../../../src/features/runner';

function setup(options: { olderCode?: boolean } = {}) {
	const written: string[] = [];
	let cleared = 0;
	let surfaceCount = 0;
	const surface: OutputSurface = {
		write: (stream, text) => written.push(`${stream}:${text}`),
		clear: () => void cleared++,
		focus: () => undefined,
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
	const calls = { stop: 0, end: 0, run: 0, clear: 0 };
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
		blockLabel: 'block 2, java',
		isOlderCode: () => options.olderCode ?? false,
		setTooltip: (element, text) => {
			tooltips.set(element, text);
			tooltipCalls++;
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
		const field = bar.element.querySelector<HTMLInputElement>('input');
		return field && !field.closest('[hidden]') ? field : null;
	};
	const status = () => bar.element.querySelector('[role="status"]')?.textContent;
	return {
		bar,
		context,
		session,
		written,
		tooltips,
		tooltipCalls: () => tooltipCalls,
		calls,
		inputs,
		button,
		input,
		status,
		surfaceCount: () => surfaceCount,
		cleared: () => cleared,
		fireTimer: () => timer?.(),
		print: (text: string) => listeners.onOutput('stdout', text),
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
			blockLabel: 'b',
			isOlderCode: () => false,
			setTooltip: () => undefined,
			onRun: () => undefined,
			onClear: () => undefined,
			createSurface: () => ({
				write: (stream, text) => written.push(`${stream}:${text}`),
				clear: () => undefined,
				focus: () => undefined,
				dispose: () => undefined,
			}),
		});
		expect(written).toEqual(['stdout:one\n', 'stderr:two\n']);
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

	it('marks the input line when the program seems to wait for input', () => {
		const { button, print, input, fireTimer } = setup();
		button('Run')?.click();
		print('name? ');
		const row = () => input()?.closest('.tinker-input');
		expect(row()?.classList.contains('tinker-waiting')).toBe(false);
		fireTimer();
		expect(row()?.classList.contains('tinker-waiting')).toBe(true);
	});

	it('sends a typed line on Enter and clears the field', () => {
		const { button, input, inputs } = setup();
		button('Run')?.click();
		const field = input() as HTMLInputElement;
		field.value = 'Mo';
		key(field, { key: 'Enter' });
		expect(inputs).toEqual(['Mo\n']);
		expect(field.value).toBe('');
	});

	it('echoes the typed line in the terminal', () => {
		const { button, input, written, print } = setup();
		button('Run')?.click();
		print('name? ');
		const field = input() as HTMLInputElement;
		field.value = 'Mo';
		key(field, { key: 'Enter' });
		expect(written).toEqual(['stdout:name? ', 'input:Mo\n']);
	});

	it('ends the input on Ctrl+D', () => {
		const { button, input, calls } = setup();
		button('Run')?.click();
		key(input() as HTMLInputElement, { key: 'd', ctrlKey: true });
		expect(calls.end).toBe(1);
	});

	it('stops the program on Ctrl+C in the input line', () => {
		const { button, input, calls } = setup();
		button('Run')?.click();
		key(input() as HTMLInputElement, { key: 'c', ctrlKey: true });
		expect(calls.stop).toBe(1);
	});

	it('leaves the input line on Escape without stopping', () => {
		const { button, input, calls } = setup();
		button('Run')?.click();
		const field = input() as HTMLInputElement;
		field.focus();
		key(field, { key: 'Escape' });
		expect(calls.stop).toBe(0);
		expect(document.activeElement).not.toBe(field);
	});

	it('copies instead of stopping when text is selected', () => {
		const { button, input, calls } = setup();
		button('Run')?.click();
		const field = input() as HTMLInputElement;
		field.value = 'abc';
		field.setSelectionRange(0, 3);
		key(field, { key: 'c', ctrlKey: true });
		expect(calls.stop).toBe(0);
	});

	it('does not send a line while an input method is composing', () => {
		const { button, input, inputs } = setup();
		button('Run')?.click();
		const field = input() as HTMLInputElement;
		field.value = 'に';
		key(field, { key: 'Enter', isComposing: true });
		expect(inputs).toEqual([]);
		expect(field.value).toBe('に');
	});

	it('closes the input field after Ctrl+D and opens it on the next run', async () => {
		const { button, input, end } = setup();
		button('Run')?.click();
		const field = input() as HTMLInputElement;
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
});
