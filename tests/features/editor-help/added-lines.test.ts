// @vitest-environment happy-dom
import { acceptCompletion, completionStatus, startCompletion } from '@codemirror/autocomplete';
import { history, undo } from '@codemirror/commands';
import { EditorSelection, EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { afterEach, describe, expect, it } from 'vitest';
import { blockCompletion, type CompletionItem } from '../../../src/features/editor-help';
import { defaultLanguages } from '../../../src/features/language-map';

const views: EditorView[] = [];
afterEach(() => {
	while (views.length) views.pop()?.destroy();
});

const arrayList: CompletionItem = {
	label: 'ArrayList',
	addedLines: [{ beforeLine: 0, lines: ['import java.util.ArrayList;'] }],
};

/** Opens the list with this item at the `|` of the note, or at `cursors`, and accepts it. */
async function accept(
	marked: string,
	item: CompletionItem = arrayList,
	cursors = [marked.indexOf('|')],
): Promise<EditorView> {
	const view = new EditorView({
		parent: document.body,
		state: EditorState.create({
			doc: marked.replace('|', ''),
			selection: EditorSelection.create(cursors.map((at) => EditorSelection.cursor(at))),
			extensions: [
				EditorState.allowMultipleSelections.of(true),
				history(),
				blockCompletion(() => ({
					languages: defaultLanguages('linux'),
					source: {
						complete: () => Promise.resolve({ label: 'Java 25', items: [item] }),
					},
				})),
			],
		}),
	});
	views.push(view);
	startCompletion(view);
	const end = Date.now() + 5000;
	while (completionStatus(view.state) !== 'active' && Date.now() < end)
		await new Promise((resolve) => setTimeout(resolve, 10));
	// The popup ignores accept keys for a moment after it opens.
	await new Promise((resolve) => setTimeout(resolve, 100));
	expect(acceptCompletion(view)).toBe(true);
	return view;
}

/** The note with `|` at the cursor. */
function shown(view: EditorView): string {
	const { head } = view.state.selection.main;
	const note = view.state.doc.toString();
	return `${note.slice(0, head)}|${note.slice(head)}`;
}

describe('accepting an item that adds lines', () => {
	it.each([
		[
			'adds the line and puts the cursor after the word',
			'```java\nclass A {\n  Arr|\n}\n```',
			'```java\nimport java.util.ArrayList;\nclass A {\n  ArrayList|\n}\n```',
		],
		[
			'adds the line above a word on the first line of the block',
			'```java\nArr|\n```',
			'```java\nimport java.util.ArrayList;\nArrayList|\n```',
		],
		[
			'adds the line when nothing is typed yet',
			'```java\n|\n```',
			'```java\nimport java.util.ArrayList;\nArrayList|\n```',
		],
		[
			'keeps the line inside a list item',
			'- Java\n\n  ```java\n  class A { Arr| }\n  ```',
			'- Java\n\n  ```java\n  import java.util.ArrayList;\n  class A { ArrayList| }\n  ```',
		],
		[
			'keeps the line inside a fence that follows the list marker',
			'1. ```java\n   class A { Arr| }\n   ```',
			'1. ```java\n   import java.util.ArrayList;\n   class A { ArrayList| }\n   ```',
		],
		[
			'keeps the line inside a callout',
			'> [!note]\n> ~~~java\n> class A { Arr| }\n> ~~~',
			'> [!note]\n> ~~~java\n> import java.util.ArrayList;\n> class A { ArrayList| }\n> ~~~',
		],
		[
			'leaves a tab that is only partly indent as it is',
			'- Java\n\n  ```java\n\tclass A { Arr| }\n  ```',
			'- Java\n\n  ```java\n  import java.util.ArrayList;\n\tclass A { ArrayList| }\n  ```',
		],
	])('%s', async (_name, before, after) => {
		expect(shown(await accept(before))).toBe(after);
	});

	it('adds the line before the block line it names', async () => {
		const item: CompletionItem = {
			label: 'ArrayList',
			addedLines: [{ beforeLine: 1, lines: ['import java.util.ArrayList;'] }],
		};

		const view = await accept('```java\npackage demo;\nclass A { Arr| }\n```', item);

		expect(view.state.doc.toString()).toBe(
			'```java\npackage demo;\nimport java.util.ArrayList;\nclass A { ArrayList }\n```',
		);
	});

	it('completes at every cursor and adds the line once', async () => {
		const note = '```java\nclass A {\n  Arr\n  Arr\n}\n```';
		const cursors = [note.indexOf('Arr') + 3, note.lastIndexOf('Arr') + 3];

		const view = await accept(note, arrayList, cursors);

		expect(view.state.doc.toString()).toBe(
			'```java\nimport java.util.ArrayList;\nclass A {\n  ArrayList\n  ArrayList\n}\n```',
		);
		expect(view.state.selection.ranges.map(({ head }) => head)).toEqual([57, 69]);
	});

	it('takes the word and the line back with one undo', async () => {
		const view = await accept('```java\nclass A { Arr| }\n```');

		undo(view);

		expect(view.state.doc.toString()).toBe('```java\nclass A { Arr }\n```');
	});
});
