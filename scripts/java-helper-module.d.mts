import type { Plugin } from 'esbuild';

export const javaHelperModuleName: string;
export function javaHelperModuleSource(directory: string): Promise<string>;
export function javaHelperEsbuildPlugin(directory: string): Plugin;
export function javaHelperVitePlugin(directory: string): {
	name: string;
	resolveId(id: string): string | undefined;
	load(id: string): Promise<string> | undefined;
};
