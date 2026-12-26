// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
	BarDirectory,
	createBarForBlock,
	type BarDependencies,
} from '../../../src/features/block-ui';
import { SavedOutputStore, hashCode } from '../../../src/features/saved-output';
import type { RunHandle, RunListeners, RunRequest } from '../../../src/features/runner';
import { SessionRegistry } from '../../../src/features/sessions';
import { parseSettings } from '../../../src/features/settings';

function setup(saved: Record<string, unknown> = {}) {
	const settings = parseSettings({ terminalLines: 7, ...saved }, 'linux');
	const store = new SavedOutputStore();
	const runs: string[] = [];
	const latest: { listeners: RunListeners; finish: () => void } = {
		listeners: { onOutput: () => undefined },
		finish: () => undefined,
	};
	const registry = new SessionRegistry({
		getSettings: () => settings,
		tempRoot: '/t',
		workingDirectory: () => '/w',
		store,
		persist: () => undefined,
		now: () => 1,
		openPaths: () => new Set<string>(),
		scheduler: { now: () => 0, setTimer: () => 1, clearTimer: () => undefined },
		start: (request: RunRequest, listeners: RunListeners): RunHandle => {
			runs.push(request.code);
			latest.listeners = listeners;
			return {
				workDirectory: '/x',
				result: new Promise((resolve) => {
					latest.finish = () =>
						resolve({ kind: 'exited', exitCode: 0, signal: null, durationMs: 1 });
				}),
				writeInput: () => undefined,
				closeInput: () => undefined,
				stop: () => Promise.resolve(),
			};
		},
	});
	const directory = new BarDirectory();
	const requested: string[] = [];
	const asked: string[] = [];
	const restarted: string[] = [];
	const listeners = new Set<() => void>();
	const dependencies: BarDependencies = {
		registry,
		directory,
		getSettings: () => settings,
		setTooltip: () => undefined,
		loadHighlighter: () => Promise.resolve(null),
		onSettingsChange: (listener) => {
			listeners.add(listener);
			return () => void listeners.delete(listener);
		},
		holdKeys: () => () => undefined,
		requestRun: (path, index, language, code) => {
			requested.push(`${path}#${index}:${language}:${code}`);
			registry.run(path, index, language, code);
		},
		canRestartJavaSession: (path, language, code) =>
			asked.push(`${path}:${language}:${code}`) > 0,
		restartJavaSession: (path) => void restarted.push(path),
	};
	return {
		dependencies,
		registry,
		directory,
		store,
		requested,
		asked,
		restarted,
		runs,
		settings,
		latest,
		listeners,
	};
}

const block = (code = 'x') => ({ path: 'a.md', index: 1, language: 'java', getCode: () => code });

describe('createBarForBlock', () => {
	it('labels the bar with the block number and language', () => {
		const { dependencies } = setup();
		const bar = createBarForBlock(dependencies, block(), document);
		expect(bar.element.getAttribute('aria-label')).toBe('Run bar for block 2, java');
	});

	it('asks the plugin to run with the current code when Run is pressed', () => {
		const { dependencies, requested } = setup();
		let code = 'v1';
		const bar = createBarForBlock(dependencies, { ...block(), getCode: () => code }, document);
		code = 'v2';
		bar.element.querySelector<HTMLButtonElement>('button')?.click();
		expect(requested).toEqual(['a.md#1:java:v2']);
	});

	it('restarts the Java session of the note through the Restart button', () => {
		const { dependencies, latest, asked, restarted } = setup();
		const bar = createBarForBlock(dependencies, block('int a = 1;'), document);
		document.body.append(bar.element);
		bar.element.querySelector<HTMLButtonElement>('button')?.click();
		latest.finish();
		return Promise.resolve().then(() => {
			expect(asked.at(-1)).toBe('a.md:java:int a = 1;');
			bar.element.querySelector<HTMLButtonElement>('.tinker-restart')?.click();
			expect(restarted).toEqual(['a.md']);
		});
	});

	it('sets the terminal height from the settings', () => {
		const { dependencies } = setup();
		const bar = createBarForBlock(dependencies, block(), document);
		document.body.append(bar.element);
		bar.element.querySelector<HTMLButtonElement>('button')?.click();
		const region = bar.element.querySelector<HTMLElement>('.tinker-terminal');
		expect(region?.style.getPropertyValue('--tinker-terminal-lines')).toBe('7');
		const css = readFileSync('src/styles/tinker.css', 'utf8');
		expect(css).not.toMatch(/\.tinker-output\s*{[^}]*--tinker-terminal-lines\s*:/);
	});

	it('keeps lines whole in the output when wrapping is off', () => {
		const { dependencies } = setup({ wrapLines: false });
		const bar = createBarForBlock(dependencies, block(), document);
		document.body.append(bar.element);
		bar.element.querySelector<HTMLButtonElement>('button')?.click();
		expect(bar.element.querySelector('.tinker-output.tinker-nowrap')).not.toBeNull();
	});

	it('follows the wrap setting when it changes, and stops listening when disposed', () => {
		const { dependencies, settings, listeners } = setup({ wrapLines: true });
		const bar = createBarForBlock(dependencies, block(), document);
		document.body.append(bar.element);
		bar.element.querySelector<HTMLButtonElement>('button')?.click();
		settings.wrapLines = false;
		listeners.forEach((listener) => listener());
		expect(bar.element.querySelector('.tinker-output.tinker-nowrap')).not.toBeNull();
		bar.dispose();
		expect(listeners.size).toBe(0);
	});

	it('names the language in the bar', () => {
		const { dependencies } = setup();
		const bar = createBarForBlock(dependencies, block(), document);
		expect(bar.element.querySelector('.tinker-language')?.textContent).toBe('java');
	});

	it('registers with the directory and leaves it when disposed', () => {
		const { dependencies, directory } = setup();
		const bar = createBarForBlock(dependencies, block(), document);
		document.body.append(bar.element);
		bar.element.querySelector<HTMLButtonElement>('button')?.click();
		expect(directory.focusOutput('a.md', 1)).toBe(true);
		bar.dispose();
		expect(directory.focusOutput('a.md', 1)).toBe(false);
	});

	it('shows saved output and the older-code warning', () => {
		const { dependencies, store } = setup();
		store.save('a.md', 1, {
			codeHash: hashCode('old'),
			exitCode: 0,
			durationMs: 100,
			savedAt: 1,
			lines: [{ stream: 'stdout', text: 'earlier' }],
		});
		const bar = createBarForBlock(dependencies, block('new'), document);
		expect(bar.element.querySelector('[role="status"]')?.textContent).toContain('older code');
		expect(bar.element.querySelector('.tinker-line')?.textContent).toBe('earlier');
	});

	it('clears the saved output when Clear is pressed', () => {
		const { dependencies, store } = setup();
		store.save('a.md', 1, {
			codeHash: hashCode('x'),
			exitCode: 0,
			durationMs: 100,
			savedAt: 1,
			lines: [{ stream: 'stdout', text: 'earlier' }],
		});
		const bar = createBarForBlock(dependencies, block('x'), document);
		const clear = [...bar.element.querySelectorAll('button')].find(
			(button) => button.getAttribute('aria-label') === 'Clear output',
		);
		clear?.click();
		expect(store.find('a.md', 1, hashCode('x'))).toBeNull();
	});

	it('uses the current output limit when the block runs again', async () => {
		const { dependencies, registry, settings, latest } = setup();
		const bar = createBarForBlock(dependencies, block(), document);
		document.body.append(bar.element);
		// The input line at the end is not output.
		const shown = () =>
			[...bar.element.querySelectorAll('.tinker-output > .tinker-line')].filter(
				(line) => !line.querySelector('.tinker-draft'),
			).length;
		settings.maxOutputLines = 50;
		bar.element.querySelector<HTMLButtonElement>('button')?.click();
		latest.listeners.onOutput('stdout', 'a\n'.repeat(20));
		expect(shown()).toBe(20);
		latest.finish();
		await registry.sessionFor('a.md', 1, 'x').settled();
		settings.maxOutputLines = 3;
		const runAgain = [...bar.element.querySelectorAll('button')].find(
			(candidate) => candidate.getAttribute('aria-label') === 'Run again',
		);
		runAgain?.click();
		latest.listeners.onOutput('stdout', 'b\n'.repeat(20));
		expect(shown()).toBeLessThanOrEqual(4);
	});

	it('does not run anything when the block is gone from its section', () => {
		const { dependencies, requested } = setup();
		let code: string | undefined = 'x';
		const bar = createBarForBlock(
			dependencies,
			{ path: 'a.md', index: 1, language: 'java', getCode: () => code },
			document,
		);
		code = undefined;
		bar.element.querySelector<HTMLButtonElement>('button')?.click();
		expect(requested).toEqual([]);
	});
});
