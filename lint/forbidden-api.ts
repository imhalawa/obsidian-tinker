import type { Linter } from 'eslint';

const message = (what: string): string =>
	`${what} is not allowed: Tinker uses the public Obsidian API only (see .claude/rules/obsidian-api.md).`;

const memberOfApp = (names: string): string =>
	`MemberExpression[property.name=/^(${names})$/][object.name='app'], ` +
	`MemberExpression[property.name=/^(${names})$/][object.property.name='app']`;

/** Syntax that reaches Obsidian internals, patches Obsidian, or hides a type error. */
export const forbiddenSyntax = [
	{
		selector: memberOfApp('commands|plugins|setting|internalPlugins|dom|keymap|hotkeyManager'),
		message: message('Reading an undocumented member of `app`'),
	},
	{
		selector: "MemberExpression[property.name='internalPlugins']",
		message: message('`internalPlugins`'),
	},
	{
		selector: "MemberExpression[property.name='getConfig']",
		message: message('`vault.getConfig`'),
	},
	{
		selector: "MemberExpression[property.name='cm']",
		message: message('`editor.cm`'),
	},
	{
		selector: "TSAsExpression > TSAsExpression[typeAnnotation.type='TSUnknownKeyword']",
		message: message('A double cast through `unknown`'),
	},
	{
		selector: "TSAsExpression[typeAnnotation.type='TSAnyKeyword']",
		message: message('A cast to `any`'),
	},
	{
		selector: "AssignmentExpression[left.object.property.name='prototype']",
		message: message('Assigning to a prototype'),
	},
	{
		selector:
			"CallExpression[callee.object.name='Object'][callee.property.name=/^(defineProperty|setPrototypeOf|assign)$/] > MemberExpression[property.name='prototype']",
		message: message('Patching a prototype'),
	},
	{
		selector:
			"CallExpression[callee.name='require'][arguments.0.value=/^(electron|@electron\\/remote)$/]",
		message: message('Electron internals'),
	},
	{
		selector:
			'MemberExpression[object.name=/^(document|activeDocument)$/][property.name=/^(querySelector|querySelectorAll|getElementById|getElementsByClassName|getElementsByTagName)$/]',
		message: message('Finding elements Obsidian owns'),
	},
	{
		selector:
			"MemberExpression[object.name='window'][property.name=/^(app|electron|require)$/]",
		message: message('A global that Obsidian does not document'),
	},
	{
		selector:
			"CallExpression[callee.name='setInterval'], CallExpression[callee.object.name='window'][callee.property.name='setInterval']",
		message: message('Polling with `setInterval`; use an event'),
	},
] satisfies readonly { selector: string; message: string }[];

export const forbiddenImports = [
	{ name: 'electron', message: message('Importing Electron') },
	{ name: '@electron/remote', message: message('Importing Electron remote') },
	{ name: 'obsidian-typings', message: message('Packages that type undocumented members') },
	{ name: 'monkey-around', message: message('Monkey patching') },
] satisfies readonly { name: string; message: string }[];

/** Regular expressions live in one central file (see .claude/rules/readability.md). */
export const regexSyntax = [
	{
		selector: 'Literal[regex]',
		message:
			'Regular expression literal: use plain string code, or name it in src/text/patterns.ts.',
	},
	{
		selector: "NewExpression[callee.name='RegExp'], CallExpression[callee.name='RegExp']",
		message: 'RegExp: use plain string code, or name the pattern in src/text/patterns.ts.',
	},
] satisfies readonly { selector: string; message: string }[];

/** The rules for plugin code. The central patterns file may use regular expressions. */
export function forbiddenApiRulesFor(options: { allowRegex: boolean }): Linter.RulesRecord {
	return {
		...forbiddenApiRules,
		'no-restricted-syntax': [
			'error',
			...forbiddenSyntax,
			...(options.allowRegex ? [] : regexSyntax),
		],
	};
}

export const forbiddenApiRules: Linter.RulesRecord = {
	'no-restricted-syntax': ['error', ...forbiddenSyntax],
	'no-restricted-imports': ['error', { paths: forbiddenImports }],
	'@typescript-eslint/no-explicit-any': 'error',
	'@typescript-eslint/ban-ts-comment': [
		'error',
		{
			'ts-ignore': true,
			'ts-expect-error': true,
			'ts-nocheck': true,
			'ts-check': false,
		},
	],
	'no-eval': 'error',
	'no-implied-eval': 'error',
};
