import obsidianmd from 'eslint-plugin-obsidianmd';
import vitest from '@vitest/eslint-plugin';
import prettier from 'eslint-config-prettier';
import globals from 'globals';
import { globalIgnores, defineConfig } from 'eslint/config';
import { forbiddenApiRulesFor } from './lint/forbidden-api.ts';

export default defineConfig(
	globalIgnores([
		'node_modules',
		'dist',
		'esbuild.config.mjs',
		'scripts/java-helper-module.mjs',
		'scripts/java-helper-module.d.mts',
		'esbuild.loaders.mjs',
		'commitlint.config.mjs',
		'version-bump.mjs',
		'versions.json',
		'main.js',
		'package.json',
		'package-lock.json',
		'tsconfig.json',
		'coverage',
		'reports',
		'.stryker-tmp',
		'.e2e-cache',
	]),
	{
		languageOptions: {
			globals: { ...globals.browser },
			parserOptions: {
				projectService: {
					allowDefaultProject: ['eslint.config.mts', 'manifest.json'],
				},
				tsconfigRootDir: import.meta.dirname,
				extraFileExtensions: ['.json'],
			},
		},
		linterOptions: { reportUnusedDisableDirectives: 'error' },
	},
	...obsidianmd.configs.recommended,
	{
		files: ['src/**/*.ts'],
		rules: forbiddenApiRulesFor({ allowRegex: false }),
	},
	{
		files: ['src/text/patterns.ts'],
		rules: forbiddenApiRulesFor({ allowRegex: true }),
	},
	{
		files: ['src/**/*.ts'],
		languageOptions: { globals: { ...globals.node } },
		rules: {
			// Desktop-only plugin: Node built-ins are allowed (manifest isDesktopOnly is true).
			'obsidianmd/no-nodejs-modules': 'off',
		},
	},
	{
		files: ['tests/**/*.ts'],
		plugins: { vitest },
		languageOptions: { globals: { ...globals.node } },
		rules: {
			...vitest.configs.recommended.rules,
			'vitest/expect-expect': 'error',
			'vitest/no-identical-title': 'error',
			'vitest/no-focused-tests': 'error',
			'vitest/no-disabled-tests': 'error',
			'obsidianmd/no-nodejs-modules': 'off',
			'obsidianmd/prefer-window-timers': 'off',
		},
	},
	{
		files: ['e2e/**/*.ts', 'scripts/**/*.ts', 'lint/**/*.ts'],
		languageOptions: { globals: { ...globals.node } },
		rules: {
			'obsidianmd/no-nodejs-modules': 'off',
			'obsidianmd/prefer-window-timers': 'off',
			'obsidianmd/hardcoded-config-path': 'off',
			'no-restricted-globals': 'off',
		},
	},
	prettier,
);
