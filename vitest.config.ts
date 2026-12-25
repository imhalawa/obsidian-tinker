import { defineConfig } from 'vitest/config';

export default defineConfig({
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
			exclude: ['src/**/*.test.ts', 'src/main.ts', 'src/**/*.d.ts', 'src/**/index.ts'],
			reporter: ['text', 'lcov'],
			thresholds: { lines: 90, functions: 90, branches: 85, statements: 90 },
		},
	},
});
