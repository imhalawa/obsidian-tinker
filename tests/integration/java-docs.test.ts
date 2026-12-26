// @vitest-environment happy-dom
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EditorState } from '@codemirror/state';
import { EditorView, showTooltip, type Tooltip } from '@codemirror/view';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
	createDocsExtension,
	createErrorExtension,
	createSignatureExtension,
} from '../../src/features/editor-help';
import {
	checkConfiguredJava,
	createJavaEngineHost,
	createJavaHelp,
	type JavaHelp,
} from '../../src/features/java-help';
import { findJava25 } from '../support/find-java';

// The whole way from the editor to the real helper and back, for docs and signature help.
let tempRoot = '';
let help: JavaHelp;
const views: EditorView[] = [];

const until = async (condition: () => boolean, milliseconds = 60_000) => {
	const end = Date.now() + milliseconds;
	while (!condition() && Date.now() < end) await new Promise((r) => setTimeout(r, 25));
	expect(condition()).toBe(true);
};

beforeAll(async () => {
	tempRoot = mkdtempSync(join(tmpdir(), 'tinker-java-docs-'));
	const java = await findJava25();
	help = createJavaHelp({
		command: () => `"${java}" {file}`,
		check: checkConfiguredJava,
		createHost: (path) => createJavaEngineHost({ java: path, tempRoot }),
		// A busy test machine must not make these give up.
		helpWaitMs: 60_000,
	});
}, 120_000);

afterAll(async () => {
	for (const view of views.splice(0)) view.destroy();
	help.dispose();
	await until(() => readdirSync(tempRoot).length === 0);
	rmSync(tempRoot, { recursive: true, force: true });
});

/** A list item with a block, so note positions and code positions differ. */
const note = '- Java\n\n  ```java\n  int twice(int n) { return n * 2; }\n  \n  ```\n';

function editor() {
	const errors = createErrorExtension({
		language: 'java',
		errors: help,
		notePath: () => 'a.md',
	});
	const docs = createDocsExtension({
		language: 'java',
		docs: help,
		holdKey: () => () => undefined,
	});
	const view = new EditorView({
		parent: document.body,
		state: EditorState.create({
			doc: note,
			selection: { anchor: note.indexOf('  \n') + 2 },
			extensions: [
				errors.extension,
				docs.extension,
				createSignatureExtension({ language: 'java', help, notePath: () => 'a.md' }),
			],
		}),
	});
	views.push(view);
	const text = () =>
		view.state
			.facet(showTooltip)
			.filter((tooltip): tooltip is Tooltip => tooltip !== null)
			.map((tooltip) => tooltip.create(view).dom.textContent)
			.join('');
	return { view, docs, text };
}

describe('Java docs and signature help', () => {
	it('shows the signature of a call as it is typed, then the docs of a JDK method', async () => {
		const { view, docs, text } = editor();
		const { head } = view.state.selection.main;
		const typed = 'twice(';
		view.dispatch({
			changes: { from: head, insert: typed },
			selection: { anchor: head + typed.length },
			userEvent: 'input.type',
		});
		await until(() => text() !== '');
		expect(text()).toBe('int twice(int n)');

		view.dispatch({
			changes: { from: head, to: head + typed.length, insert: '"abc".substring(1);' },
			userEvent: 'input.type',
		});
		const tooltip = await docs.hover(view, view.state.doc.toString().indexOf('substring'), 1);
		const shown = tooltip?.create(view).dom.textContent ?? '';
		expect(shown).toContain('String substring(int beginIndex)');
		expect(shown).toContain('Returns a string that is a substring of this string.');
	}, 120_000);
});
