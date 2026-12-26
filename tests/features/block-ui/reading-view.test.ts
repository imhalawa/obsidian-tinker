// @vitest-environment happy-dom
import type { MarkdownPostProcessorContext, MarkdownRenderChild } from 'obsidian';
import { describe, expect, it } from 'vitest';
import { BarDirectory, type BarDependencies } from '../../../src/features/block-ui';
import { createReadingViewProcessor } from '../../../src/features/block-ui/reading-view';
import { SavedOutputStore } from '../../../src/features/saved-output';
import { SessionRegistry } from '../../../src/features/sessions';
import { parseSettings } from '../../../src/features/settings';

const note = '# T\n\n```python\nprint(1)\n```\n';

function setup(readNote: () => Promise<string> = () => Promise.resolve(note)) {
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
		requestRun: (_path, _index, _language, code) => {
			requested.push(code);
		},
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
});
