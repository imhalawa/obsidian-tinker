import { defineConfig } from 'vitest/config';
import { javaHelperVitePlugin } from './scripts/java-helper-module.mjs';

export default defineConfig({
	plugins: [javaHelperVitePlugin(`${import.meta.dirname}/src/features/java-help/helper`)],
	resolve: {
		alias: {
			obsidian: `${import.meta.dirname}/tests/mocks/obsidian.ts`,
		},
	},
	test: {
		testTimeout: 30000,
		include: ['tests/**/*.test.ts', 'src/**/*.test.ts'],
		coverage: {
			provider: 'v8',
			include: ['src/**/*.ts'],
			exclude: [
				'src/**/*.test.ts',
				'src/main.ts',
				'src/**/*.d.ts',
				// Obsidian-coupled files: covered by the real Obsidian tests in e2e/.
				'src/obsidian-adapter/**',
				'src/features/block-ui/editor-extension.ts',
				'src/features/first-run/first-run-modal.ts',
				'src/features/settings/settings-tab.ts',
				// Needs a real Worker: covered by the real Obsidian tests in e2e/.
				'src/features/lsp/engine/create-worker-from-source.ts',
			],
			reporter: ['text', 'lcov'],
			thresholds: { lines: 90, functions: 90, branches: 85, statements: 90 },
		},
	},
});
