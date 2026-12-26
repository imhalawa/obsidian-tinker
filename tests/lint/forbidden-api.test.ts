import { Linter } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, expect, it } from 'vitest';
import { forbiddenApiRules, forbiddenApiRulesFor } from '../../lint/forbidden-api.ts';

const linter = new Linter({ configType: 'flat' });

function findingsFor(code: string): { ruleId: string | null; message: string }[] {
	const results = linter.verify(
		code,
		[
			{
				files: ['**/*.ts'],
				languageOptions: { parser: tseslint.parser, globals: { setTimeout: 'readonly' } },
				plugins: { '@typescript-eslint': tseslint.plugin },
				rules: forbiddenApiRules,
			},
		],
		{ filename: 'sample.ts' },
	);
	return results.map(({ ruleId, message }) => ({ ruleId, message }));
}

function messagesFor(code: string): string[] {
	return findingsFor(code).map((finding) => finding.message);
}

describe('forbidden Obsidian API rules', () => {
	it.each([
		['app.commands', 'const c = app.commands;', 'no-restricted-syntax'],
		['this.app.plugins', 'const p = this.app.plugins;', 'no-restricted-syntax'],
		['app.setting', 'app.setting.open();', 'no-restricted-syntax'],
		['app.hotkeyManager', 'const h = app.hotkeyManager;', 'no-restricted-syntax'],
		['app.internalPlugins', 'const i = app.internalPlugins;', 'no-restricted-syntax'],
		['any internalPlugins access', 'const i = thing.internalPlugins;', 'no-restricted-syntax'],
		['vault.getConfig', 'const v = vault.getConfig("x");', 'no-restricted-syntax'],
		['editor.cm', 'const view = editor.cm;', 'no-restricted-syntax'],
		[
			'a double cast through unknown',
			'const x = value as unknown as Thing;',
			'no-restricted-syntax',
		],
		['a cast to any', 'const x = value as any;', '@typescript-eslint/no-explicit-any'],
		['an explicit any', 'let x: any;', '@typescript-eslint/no-explicit-any'],
		['a computed app member', "const c = app['commands'];", 'no-restricted-syntax'],
		['a computed getConfig', "const v = vault['getConfig']('x');", 'no-restricted-syntax'],
		['a computed querySelector', "document['querySelector']('.a');", 'no-restricted-syntax'],
		['a dynamic import of electron', "await import('electron');", 'no-restricted-syntax'],
		['a dynamic import of monkey-around', "import('monkey-around');", 'no-restricted-syntax'],
		['a template literal key', 'const c = app[`commands`];', 'no-restricted-syntax'],
		['a template literal import', 'import(`electron`);', 'no-restricted-syntax'],
		['a subpath require', "require('electron/main');", 'no-restricted-syntax'],
		['a subpath import', "import('obsidian-typings/implementations');", 'no-restricted-syntax'],
		['a subpath static import', "import 'electron/main';", 'no-restricted-imports'],
		['globalThis setInterval', 'globalThis.setInterval(() => 1, 1);', 'no-restricted-syntax'],
		['a computed setInterval', "window['setInterval'](() => 1, 1);", 'no-restricted-syntax'],
		[
			'a computed prototype call',
			"Object['defineProperty'](A.prototype, 'a', {});",
			'no-restricted-syntax',
		],
		['new Function', "new Function('return 1');", 'no-new-func'],
		['eval', "eval('1');", 'no-eval'],
		['a string callback for a timeout', "setTimeout('run()', 1);", 'no-implied-eval'],
		[
			'@ts-ignore',
			'// @ts' + '-ignore\nconst x: number = "a";',
			'@typescript-eslint/ban-ts-comment',
		],
		[
			'@ts-expect-error',
			'// @ts' + '-expect-error\nconst x: number = "a";',
			'@typescript-eslint/ban-ts-comment',
		],
		['a prototype assignment', 'Thing.prototype.run = () => 1;', 'no-restricted-syntax'],
		[
			'Object.defineProperty on a prototype',
			'Object.defineProperty(Thing.prototype, "a", {});',
			'no-restricted-syntax',
		],
		['require of electron', 'const e = require("electron");', 'no-restricted-syntax'],
		['import of electron', 'import { remote } from "electron";', 'no-restricted-imports'],
		['import of obsidian-typings', 'import "obsidian-typings";', 'no-restricted-imports'],
		[
			'import of monkey-around',
			'import { around } from "monkey-around";',
			'no-restricted-imports',
		],
		['document.querySelector', 'document.querySelector(".workspace");', 'no-restricted-syntax'],
		[
			'activeDocument.getElementById',
			'activeDocument.getElementById("x");',
			'no-restricted-syntax',
		],
		['setInterval', 'setInterval(() => 1, 100);', 'no-restricted-syntax'],
		['window.setInterval', 'window.setInterval(() => 1, 100);', 'no-restricted-syntax'],
	])('rejects %s', (_name, code, ruleId) => {
		expect(findingsFor(code).map((finding) => finding.ruleId)).toContain(ruleId);
	});

	it.each([
		['a public API call', 'const f = app.vault.getFiles();'],
		['a typed cast', 'const x = value as Thing;'],
		['unknown narrowed by a guard', 'function f(v: unknown) { return typeof v === "string"; }'],
		[
			'an element the plugin made',
			'const el = container.createDiv(); el.querySelector("span");',
		],
		['a timeout', 'setTimeout(() => 1, 100);'],
		['the documented app.keymap', 'app.keymap.pushScope(scope);'],
	])('allows %s', (_name, code) => {
		expect(messagesFor(code)).toEqual([]);
	});
});

describe('regular expression rule', () => {
	const run = (code: string, allowRegex: boolean): string[] =>
		linter
			.verify(
				code,
				[
					{
						files: ['**/*.ts'],
						languageOptions: { parser: tseslint.parser },
						plugins: { '@typescript-eslint': tseslint.plugin },
						rules: forbiddenApiRulesFor({ allowRegex }),
					},
				],
				{ filename: 'sample.ts' },
			)
			.map((result) => result.message);

	it.each([
		['a regex literal', 'const a = /x/.test(b);'],
		['new RegExp', "const a = new RegExp('x');"],
		['RegExp called', "const a = RegExp('x');"],
	])('rejects %s outside the patterns file', (_name, code) => {
		expect(run(code, false).some((message) => message.includes('patterns.ts'))).toBe(true);
	});

	it('allows regular expressions in the patterns file', () => {
		expect(run('const a = /x/;', true)).toEqual([]);
	});
});
