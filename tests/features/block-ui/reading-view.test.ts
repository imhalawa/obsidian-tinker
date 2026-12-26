// @vitest-environment happy-dom
import type { MarkdownPostProcessorContext, MarkdownRenderChild } from 'obsidian';
import { describe, expect, it } from 'vitest';
import { BarDirectory, type BarDependencies } from '../../../src/features/block-ui';
import { createReadingViewProcessor } from '../../../src/features/block-ui/reading-view';
import { SavedOutputStore } from '../../../src/features/saved-output';
import { SessionRegistry } from '../../../src/features/sessions';
import { parseSettings } from '../../../src/features/settings';

const note = '# T\n\n```python\nprint(1)\n```\n';

function setup(
	readNote: () => Promise<string> = () => Promise.resolve(note),
	extra: Partial<BarDependencies> = {},
) {
	const settings = parseSettings(null, 'linux');
	const requested: string[] = [];
	const registry = new SessionRegistry({
		getSettings: () => settings,
		tempRoot: '/t',
		workingDirectory: () => '/w',
		store: new SavedOutputStore(),
		persist: () => undefined,
		now: () => 1,
		openPaths: () => new Set<string>(),
		scheduler: { now: () => 0, setTimer: () => 1, clearTimer: () => undefined },
		start: () => ({
			workDirectory: '/x',
			result: new Promise(() => undefined),
			writeInput: () => undefined,
			closeInput: () => undefined,
			stop: () => Promise.resolve(),
		}),
	});
	const directory = new BarDirectory();
	const dependencies: BarDependencies = {
		registry,
		directory,
		getSettings: () => settings,
		setTooltip: () => undefined,
		onSettingsChange: () => () => undefined,
		holdKeys: () => () => undefined,
		loadHighlighter: () => Promise.resolve(null),
		requestRun: (_path, _index, _language, code) => {
			requested.push(code);
		},
		canRestartJavaSession: () => false,
		restartJavaSession: () => undefined,
		...extra,
	};
	const children: MarkdownRenderChild[] = [];
	let current: ReturnType<MarkdownPostProcessorContext['getSectionInfo']> = {
		text: note,
		lineStart: 2,
		lineEnd: 4,
	};
	const context = {
		sourcePath: 'a.md',
		getSectionInfo: () => current,
		addChild: (child: MarkdownRenderChild) => children.push(child),
	} as unknown as MarkdownPostProcessorContext;
	const process = createReadingViewProcessor(dependencies, readNote);
	return {
		directory,
		process,
		context,
		children,
		requested,
		setSection: (value: typeof current) => (current = value),
	};
}

describe('createReadingViewProcessor', () => {
	it('adds a bar even when the section is not in the page yet', async () => {
		const { process, context } = setup();
		const element = document.createElement('div');
		await process(element, context);
		expect(element.querySelectorAll('.tinker-bar')).toHaveLength(1);
	});

	it('runs the code the bar was drawn for', async () => {
		const { process, context, requested } = setup();
		const element = document.createElement('div');
		await process(element, context);
		element.querySelector<HTMLButtonElement>('button')?.click();
		expect(requested).toEqual(['print(1)']);
	});

	it('runs nothing when the block at that place changed', async () => {
		const { process, context, requested, setSection } = setup();
		const element = document.createElement('div');
		await process(element, context);
		setSection({ text: '```python\nprint(2)\n```', lineStart: 2, lineEnd: 4 });
		element.querySelector<HTMLButtonElement>('button')?.click();
		expect(requested).toEqual([]);
	});

	it('runs nothing when lines were added above and another block now fills the place', async () => {
		const { process, context, requested, setSection } = setup();
		const element = document.createElement('div');
		await process(element, context);
		// Another block now sits where the bar was drawn, and the old block moved further down.
		const edited = '# T\n\n```python\nprint(9)\n```\n\n```python\nprint(1)\n```\n';
		setSection({ text: edited, lineStart: 2, lineEnd: 4 });
		element.querySelector<HTMLButtonElement>('button')?.click();
		expect(requested).toEqual([]);
	});

	it('runs nothing when the section no longer covers the block', async () => {
		const { process, context, requested, setSection } = setup();
		const element = document.createElement('div');
		await process(element, context);
		setSection({ text: 'plain text', lineStart: 2, lineEnd: 2 });
		element.querySelector<HTMLButtonElement>('button')?.click();
		expect(requested).toEqual([]);
	});

	it('runs nothing when the section is gone', async () => {
		const { process, context, requested, setSection } = setup();
		const element = document.createElement('div');
		await process(element, context);
		setSection(null);
		element.querySelector<HTMLButtonElement>('button')?.click();
		expect(requested).toEqual([]);
	});

	it('adds no bar when the section was unloaded while the note was read', async () => {
		let release: (text: string) => void = () => undefined;
		const read = new Promise<string>((resolve) => (release = resolve));
		const { process, context, children } = setup(() => read);
		const element = document.createElement('div');
		const pending = process(element, context);
		children[0]?.onunload();
		release(note);
		await pending;
		expect(element.querySelectorAll('.tinker-bar')).toHaveLength(0);
	});

	it('takes the bars away when the section is unloaded', async () => {
		const { process, context, children, directory } = setup();
		let removed = 0;
		const add = directory.add.bind(directory);
		directory.add = (path, index, handle) => {
			const remove = add(path, index, handle);
			return () => {
				removed++;
				remove();
			};
		};
		const element = document.createElement('div');
		await process(element, context);
		children[0]?.onunload();
		expect(removed).toBe(1);
	});

	it('adds nothing when the note cannot be read', async () => {
		const { process, context } = setup(() => Promise.reject(new Error('gone')));
		const element = document.createElement('div');
		await process(element, context);
		expect(element.querySelectorAll('.tinker-bar')).toHaveLength(0);
	});

	describe('the cell Tinker draws in place of the code box', () => {
		const withBoxes = (...codes: string[]) => {
			const element = document.createElement('div');
			for (const code of codes) {
				const box = element.appendChild(document.createElement('pre'));
				box.appendChild(document.createElement('code')).textContent = code;
			}
			return element;
		};

		it("puts the code, then the bar, in one cell and takes Obsidian's code box away", async () => {
			const { process, context } = setup();
			const element = withBoxes('print(1)');
			await process(element, context);
			expect(element.querySelector('pre')).toBeNull();
			const cell = element.querySelector('.tinker-cell');
			expect(
				[...(cell?.children ?? [])].map((child) => child.className.split(' ')[0]),
			).toEqual(['tinker-code', 'tinker-bar']);
		});

		it('numbers a language without a grammar and shows its code plain', async () => {
			const { process, context } = setup();
			const element = withBoxes('print(1)');
			await process(element, context);
			expect(element.querySelector('.tinker-numbered')).not.toBeNull();
			expect(element.querySelector('.tinker-row')?.textContent).toBe('print(1)');
		});

		it('shows plain code when the highlighter cannot be loaded', async () => {
			const { process, context } = setup(undefined, {
				loadHighlighter: () => Promise.reject(new Error('no prism')),
			});
			const element = withBoxes('print(1)');
			await process(element, context);
			expect(element.querySelector('.tinker-row')?.textContent).toBe('print(1)');
		});

		it('leaves a code box alone when no block of the section can run', async () => {
			const text = '# T\n\n```text\nhello\n```\n';
			const { process, context } = setup(() => Promise.resolve(text));
			const element = withBoxes('hello');
			await process(element, {
				...context,
				getSectionInfo: () => ({ text, lineStart: 2, lineEnd: 4 }),
			});
			expect(element.querySelector('pre')).not.toBeNull();
			expect(element.querySelector('.tinker-cell')).toBeNull();
		});

		it('keeps the code box and adds the bar after it when the boxes do not match the blocks', async () => {
			const { process, context } = setup();
			const element = withBoxes('a', 'b');
			await process(element, context);
			expect(element.querySelectorAll('pre')).toHaveLength(2);
			expect(element.querySelectorAll('.tinker-bar')).toHaveLength(1);
			expect(element.querySelector('.tinker-cell')).toBeNull();
		});

		it('keeps a box whose text is not the code of the block', async () => {
			const { process, context } = setup();
			const element = withBoxes('<pre> that is raw html');
			await process(element, context);
			expect(element.querySelector('pre')).not.toBeNull();
			expect(element.querySelector('.tinker-cell')).toBeNull();
			expect(element.querySelectorAll('.tinker-bar')).toHaveLength(1);
		});

		it('draws a runnable block that sits next to a block that cannot run', async () => {
			const text = '# T\n\n```text\nhello\n```\n\n```python\nprint(1)\n```\n';
			const { process, context } = setup(() => Promise.resolve(text));
			const element = withBoxes('hello', 'print(1)');
			await process(element, {
				...context,
				getSectionInfo: () => ({ text, lineStart: 2, lineEnd: 8 }),
			});
			const boxes = [...element.querySelectorAll('pre')];
			expect(boxes.map((box) => box.textContent)).toEqual(['hello']);
			expect(element.querySelector('.tinker-row')?.textContent).toBe('print(1)');
		});

		it('matches a box by its code, not by the buttons next to it', async () => {
			const { process, context } = setup();
			const element = withBoxes('print(1)\n');
			element
				.querySelector('pre')
				?.appendChild(document.createElement('button'))
				.append('Copy');
			await process(element, context);
			expect(element.querySelector('pre')).toBeNull();
			expect(element.querySelector('.tinker-cell')).not.toBeNull();
		});

		it('follows the line number setting', async () => {
			let notify: () => void = () => undefined;
			let numbers = true;
			const settings = parseSettings(null, 'linux');
			const { process, context } = setup(undefined, {
				getSettings: () => ({ ...settings, showLineNumbers: numbers }),
				onSettingsChange: (listener) => {
					notify = listener;
					return () => undefined;
				},
			});
			const element = withBoxes('print(1)');
			await process(element, context);
			expect(element.querySelector('.tinker-numbered')).not.toBeNull();
			numbers = false;
			notify();
			expect(element.querySelector('.tinker-numbered')).toBeNull();
		});

		it('keeps the box of a very long block, so the note stays quick to draw', async () => {
			const long = Array.from({ length: 2001 }, (_, line) => `x${line}`).join('\n');
			const text = '```python\n' + long + '\n```\n';
			const { process, context } = setup(() => Promise.resolve(text));
			const element = withBoxes(long);
			await process(element, {
				...context,
				getSectionInfo: () => ({ text, lineStart: 0, lineEnd: 2002 }),
			});
			expect(element.querySelector('pre')).not.toBeNull();
			expect(element.querySelector('.tinker-cell')).toBeNull();
			expect(element.querySelectorAll('.tinker-bar')).toHaveLength(1);
		});

		it('puts the bar of a block that keeps its box right after that box', async () => {
			const long = Array.from({ length: 2001 }, (_, line) => `x${line}`).join('\n');
			const text = '```python\n' + long + '\n```\n\n```python\nprint(2)\n```\n';
			const { process, context } = setup(() => Promise.resolve(text));
			const element = withBoxes(long, 'print(2)');
			await process(element, {
				...context,
				getSectionInfo: () => ({ text, lineStart: 0, lineEnd: 2007 }),
			});
			const order = [...element.children].map(
				(child) => child.className.split(' ')[0] || child.tagName,
			);
			expect(order).toEqual(['PRE', 'tinker-bar', 'tinker-cell']);
		});

		it('keeps the code visible when the cell fails to draw', async () => {
			const { process, context } = setup(undefined, {
				onSettingsChange: () => {
					throw new Error('settings broke');
				},
			});
			const element = withBoxes('print(1)');
			await process(element, context);
			expect(element.querySelector('pre code')?.textContent).toBe('print(1)');
			expect(element.querySelector('.tinker-cell')).toBeNull();
			expect(element.querySelectorAll('.tinker-bar')).toHaveLength(1);
		});

		it('follows the wrap setting and stops listening when the section is unloaded', async () => {
			let notify: () => void = () => undefined;
			let listening = 0;
			let wrap = true;
			const settings = parseSettings(null, 'linux');
			const { process, context, children } = setup(undefined, {
				getSettings: () => ({ ...settings, wrapLines: wrap }),
				onSettingsChange: (listener) => {
					notify = listener;
					listening++;
					return () => void listening--;
				},
			});
			const element = withBoxes('print(1)');
			await process(element, context);
			wrap = false;
			notify();
			expect(element.querySelector('.tinker-nowrap')).not.toBeNull();
			children[0]?.onunload();
			expect(listening).toBe(0);
		});
	});
});
