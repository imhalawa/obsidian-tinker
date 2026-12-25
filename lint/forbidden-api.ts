import type { Linter } from 'eslint';

const message = (what: string): string =>
	`${what} is not allowed: Tinker uses the public Obsidian API only (see .claude/rules/obsidian-api.md).`;

/** A member read by name, written `a.name` or `a['name']`, on anything matching `object`. */
const member = (names: string, object = ''): string =>
	`MemberExpression${object}[property.name=/^(${names})$/][computed=false], ` +
	`MemberExpression${object}[property.value=/^(${names})$/][computed=true], ` +
	`MemberExpression${object}[property.quasis.0.value.cooked=/^(${names})$/][computed=true]`;

const memberOfApp = (names: string): string =>
	`${member(names, "[object.name='app']")}, ${member(names, "[object.property.name='app']")}`;

/** A forbidden module and anything inside it, such as `electron/main`. */
const forbiddenModules = '(electron|@electron\\/remote|obsidian-typings|monkey-around)(\\/.*)?';

/** The text of a string or a template literal with no placeholders. */
const textOf = (path: string, pattern: string): string =>
	`[${path}.value=/^${pattern}$/], [${path}.quasis.0.value.cooked=/^${pattern}$/]`;

/** Syntax that reaches Obsidian internals, patches Obsidian, or hides a type error. */
export const forbiddenSyntax = [
	{
		selector: memberOfApp('commands|plugins|setting|internalPlugins|dom|keymap|hotkeyManager'),
		message: message('Reading an undocumented member of `app`'),
	},
	{
		selector: member('internalPlugins'),
		message: message('`internalPlugins`'),
	},
	{
		selector: member('getConfig'),
		message: message('`vault.getConfig`'),
	},
	{
		selector: member('cm'),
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
		selector:
			"AssignmentExpression[left.object.property.name='prototype'], AssignmentExpression[left.object.property.value='prototype']",
		message: message('Assigning to a prototype'),
	},
	{
		selector:
			"CallExpression[callee.object.name='Object']:matches([callee.property.name=/^(defineProperty|setPrototypeOf|assign)$/], [callee.property.value=/^(defineProperty|setPrototypeOf|assign)$/]) > MemberExpression[property.name='prototype']",
		message: message('Patching a prototype'),
	},
	{
		selector: `CallExpression[callee.name='require']:matches(${textOf('arguments.0', forbiddenModules)})`,
		message: message('Requiring a forbidden module'),
	},
	{
		selector: `ImportExpression:matches(${textOf('source', forbiddenModules)})`,
		message: message('Importing a forbidden module'),
	},
	{
		selector: member(
			'querySelector|querySelectorAll|getElementById|getElementsByClassName|getElementsByTagName',
			'[object.name=/^(document|activeDocument)$/]',
		),
		message: message('Finding elements Obsidian owns'),
	},
	{
		selector: member('app|electron|require', '[object.name=/^(window|globalThis)$/]'),
		message: message('A global that Obsidian does not document'),
	},
	{
		selector: `CallExpression[callee.name='setInterval'], ${member('setInterval', '[object.name=/^(window|globalThis)$/]')}`,
		message: message('Polling with `setInterval`; use an event'),
	},
] satisfies readonly { selector: string; message: string }[];

export const forbiddenImports = [
	{ name: 'electron', message: message('Importing Electron') },
	{ name: '@electron/remote', message: message('Importing Electron remote') },
	{ name: 'obsidian-typings', message: message('Packages that type undocumented members') },
	{ name: 'monkey-around', message: message('Monkey patching') },
] satisfies readonly { name: string; message: string }[];

export const forbiddenImportPatterns = forbiddenImports.map(({ name, message: text }) => ({
	group: [`${name}/*`],
	message: text,
}));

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
	'no-restricted-imports': [
		'error',
		{ paths: forbiddenImports, patterns: forbiddenImportPatterns },
	],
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
	'no-new-func': 'error',
	'no-implied-eval': 'error',
};
