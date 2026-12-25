import { Linter } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, expect, it } from 'vitest';
import { forbiddenApiRules, forbiddenApiRulesFor } from '../../lint/forbidden-api.ts';

const linter = new Linter({ configType: 'flat' });

function messagesFor(code: string): string[] {
	const results = linter.verify(
		code,
		[
			{
				files: ['**/*.ts'],
				languageOptions: { parser: tseslint.parser },
				plugins: { '@typescript-eslint': tseslint.plugin },
				rules: forbiddenApiRules,
			},
		],
		{ filename: 'sample.ts' },
	);
	return results.map((result) => result.message);
}

describe('forbidden Obsidian API rules', () => {
	it.each([
		['app.commands', 'const c = app.commands;'],
		['this.app.plugins', 'const p = this.app.plugins;'],
		['app.setting', 'app.setting.open();'],
		['app.internalPlugins', 'const i = app.internalPlugins;'],
		['any internalPlugins access', 'const i = thing.internalPlugins;'],
		['vault.getConfig', 'const v = vault.getConfig("x");'],
		['editor.cm', 'const view = editor.cm;'],
		['a double cast through unknown', 'const x = value as unknown as Thing;'],
		['a cast to any', 'const x = value as any;'],
		['an explicit any', 'let x: any;'],
		['@ts-ignore', '// @ts-ignore\nconst x: number = "a";'],
		['@ts-expect-error', '// @ts-expect-error\nconst x: number = "a";'],
		['a prototype assignment', 'Thing.prototype.run = () => 1;'],
		[
			'Object.defineProperty on a prototype',
			'Object.defineProperty(Thing.prototype, "a", {});',
		],
		['require of electron', 'const e = require("electron");'],
		['import of electron', 'import { remote } from "electron";'],
		['import of obsidian-typings', 'import "obsidian-typings";'],
		['import of monkey-around', 'import { around } from "monkey-around";'],
		['document.querySelector', 'document.querySelector(".workspace");'],
		['activeDocument.getElementById', 'activeDocument.getElementById("x");'],
		['setInterval', 'setInterval(() => 1, 100);'],
		['window.setInterval', 'window.setInterval(() => 1, 100);'],
	])('rejects %s', (_name, code) => {
		expect(messagesFor(code).length).toBeGreaterThan(0);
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
