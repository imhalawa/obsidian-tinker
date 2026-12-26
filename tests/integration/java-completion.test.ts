// @vitest-environment happy-dom
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { acceptCompletion, completionStatus, currentCompletions } from '@codemirror/autocomplete';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
	blockCompletion,
	combineSources,
	createJavaSource,
	wordsSource,
} from '../../src/features/editor-help';
import {
	checkConfiguredJava,
	createJavaEngineHost,
	createJavaHelp,
	type JavaHelp,
} from '../../src/features/java-help';
import { defaultLanguages } from '../../src/features/language-map';
import { findJava25 } from '../support/find-java';

// The whole way from a keystroke to an accepted name, with the real helper and a real editor.
let tempRoot = '';
let help: JavaHelp;
const views: EditorView[] = [];

const until = async <Value>(read: () => Value | Promise<Value>, milliseconds = 60_000) => {
	const end = Date.now() + milliseconds;
	let value = await read();
	while (!value && Date.now() < end) {
		await new Promise((resolve) => setTimeout(resolve, 25));
		value = await read();
	}
	expect(value).toBeTruthy();
};

beforeAll(async () => {
	tempRoot = mkdtempSync(join(tmpdir(), 'tinker-java-completion-'));
	const java = await findJava25();
	help = createJavaHelp({
		command: () => `"${java}" {file}`,
		check: checkConfiguredJava,
		createHost: (path) => createJavaEngineHost({ java: path, tempRoot }),
		// A busy test machine must not push these onto the words.
		startWaitMs: 60_000,
		answerWaitMs: 60_000,
	});
}, 120_000);

afterAll(async () => {
	for (const view of views.splice(0)) view.destroy();
	help.dispose();
	await until(() => readdirSync(tempRoot).length === 0);
	rmSync(tempRoot, { recursive: true, force: true });
});

/** An editor with the cursor at the `|` of the note. */
function editor(marked: string): EditorView {
	const source = combineSources([createJavaSource(help), wordsSource]);
	const view = new EditorView({
		parent: document.body,
		state: EditorState.create({
			doc: marked.replace('|', ''),
			selection: { anchor: marked.indexOf('|') },
			extensions: blockCompletion(() => ({
				languages: defaultLanguages('linux'),
				source,
			})),
		}),
	});
	views.push(view);
	return view;
}

function type(view: EditorView, text: string): void {
	for (const character of text) {
		const { head } = view.state.selection.main;
		view.dispatch({
			changes: { from: head, insert: character },
			selection: { anchor: head + character.length },
			userEvent: 'input.type',
		});
	}
}

/** Waits for the list to hold this name, then accepts its first entry. */
async function accept(view: EditorView, label: string): Promise<void> {
	await until(
		() =>
			completionStatus(view.state) === 'active' &&
			currentCompletions(view.state)[0]?.label === label,
	);
	// The popup ignores accept keys for a moment after it opens.
	await new Promise((resolve) => setTimeout(resolve, 100));
	expect(acceptCompletion(view)).toBe(true);
}

describe('Java completion', () => {
	it('lists the members after a dot is typed, under the Java version', async () => {
		const view = editor('- Java\n\n  ```java\n  String greeting = "hi";\n  |\n  ```\n');

		type(view, 'greeting.');
		await until(() => currentCompletions(view.state).some((one) => one.label === 'length'));

		const length = currentCompletions(view.state).find((one) => one.label === 'length');
		expect(length?.detail).toBe('int length()');
		const { section } = length ?? {};
		expect(typeof section === 'string' ? section : section?.name).toMatch(/^Java \d+$/);
		type(view, 'toUpp');
		await accept(view, 'toUpperCase');
		expect(view.state.doc.line(5).text).toBe('  greeting.toUpperCase');
	});

	it('knows a class of an earlier block', async () => {
		const view = editor(
			'```java\nclass Dog { void bark(int loud) {} }\n```\n\n```java\nnew Dog().|\n```\n',
		);

		type(view, 'ba');
		await accept(view, 'bark');

		expect(view.state.doc.line(6).text).toBe('new Dog().bark');
	});

	it('adds the import with the class that needs it', async () => {
		const view = editor('- Java\n\n  ```java\n  class Zoo {\n    |\n  }\n  ```\n');

		type(view, 'ArrayLis');
		await accept(view, 'ArrayList');

		expect(view.state.doc.toString()).toBe(
			'- Java\n\n  ```java\n  import java.util.ArrayList;\n  class Zoo {\n    ArrayList\n  }\n  ```\n',
		);
	});
});
