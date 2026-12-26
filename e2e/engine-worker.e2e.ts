import { buildSync } from 'esbuild';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ObsidianApp } from './support/obsidian-app';

// The real source of the module, bundled so the window runs the code that ships.
const createWorkerFromSourceCode = buildSync({
	entryPoints: ['src/features/lsp/engine/create-worker-from-source.ts'],
	bundle: true,
	write: false,
	format: 'iife',
	globalName: 'workerModule',
}).outputFiles[0]?.text;

const echoSource = 'self.onmessage = (event) => self.postMessage("echo:" + event.data);';

let app: ObsidianApp;
beforeAll(async () => {
	app = await ObsidianApp.start();
});
afterAll(async () => {
	await app?.stop();
});

describe('an engine Worker in real Obsidian', () => {
	it('answers a message from a Worker built from source', async () => {
		const answer = await app.evaluate<string>(`(async () => {
			${createWorkerFromSourceCode}
			const worker = workerModule.createWorkerFromSource(${JSON.stringify(echoSource)});
			const reply = new Promise((resolve, reject) => {
				worker.addEventListener("message", (event) => resolve(event.data));
				worker.addEventListener("error", () => reject(new Error("The Worker failed.")));
			});
			worker.postMessage("hello");
			try {
				return await reply;
			} finally {
				worker.terminate();
			}
		})()`);
		expect(answer).toBe('echo:hello');
	});
});
