// @vitest-environment happy-dom
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EditorView } from '@codemirror/view';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createErrorExtension } from '../../src/features/editor-help';
import {
	checkConfiguredJava,
	createJavaEngineHost,
	createJavaErrors,
} from '../../src/features/java-help';
import { findJava25 } from '../support/find-java';

// The whole way from a keystroke to an underline, with the real helper and a real editor.
let tempRoot = '';
beforeAll(() => {
	tempRoot = mkdtempSync(join(tmpdir(), 'tinker-java-marks-'));
});
afterAll(() => {
	rmSync(tempRoot, { recursive: true, force: true });
});

const until = async (condition: () => boolean, milliseconds = 60_000) => {
	const end = Date.now() + milliseconds;
	while (!condition() && Date.now() < end) await new Promise((r) => setTimeout(r, 25));
	expect(condition()).toBe(true);
};

/** A list item, so the positions must pass the indent. */
const note = '- Java\n\n  ```java\n  String greeting = missing;\n  ```\n';

describe('Java error marks', () => {
	it('underlines a wrong line when it is edited, and not once it is fixed', async () => {
		const java = await findJava25();
		const errors = createJavaErrors({
			command: () => `"${java}" {file}`,
			check: checkConfiguredJava,
			createHost: (path) => createJavaEngineHost({ java: path, tempRoot }),
		});
		const help = createErrorExtension({ language: 'java', errors, notePath: () => 'a.md' });
		const view = new EditorView({ doc: note, extensions: help.extension });
		const marked = () =>
			[...view.dom.querySelectorAll('.tinker-error')].map((mark) => mark.textContent);
		const insert = (from: number, text: string) =>
			view.dispatch({ changes: { from, insert: text }, userEvent: 'input.type' });

		expect(readdirSync(tempRoot)).toEqual([]);
		insert(view.state.doc.line(4).to, ' ');
		await until(() => marked().join() === 'missing');

		insert(view.state.doc.line(4).from, '  String missing;\n');
		await until(() => marked().length === 0);

		view.destroy();
		errors.dispose();
		await until(() => readdirSync(tempRoot).length === 0);
	}, 120_000);
});
