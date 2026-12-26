import { describe, expect, it } from 'vitest';
import { createWorkerFromSource } from '../../../../src/features/lsp/engine/create-worker-from-source';
import { FakeWorker } from './fake-worker';

function setup(construct: (url: string) => FakeWorker) {
	const revoked: string[] = [];
	const deps = {
		createObjectURL: () => 'blob:fake',
		revokeObjectURL: (url: string) => revoked.push(url),
		createWorker: construct,
	};
	return { deps, revoked };
}

describe('createWorkerFromSource', () => {
	it('revokes the URL and rethrows when the Worker cannot be built', () => {
		const { deps, revoked } = setup(() => {
			throw new Error('no worker');
		});
		expect(() => createWorkerFromSource('x', deps)).toThrow('no worker');
		expect(revoked).toEqual(['blob:fake']);
	});

	it('revokes the URL once when the Worker is terminated', () => {
		const fake = new FakeWorker();
		const { deps, revoked } = setup(() => fake);
		const worker = createWorkerFromSource('x', deps);
		worker.terminate();
		worker.terminate();
		expect(revoked).toEqual(['blob:fake']);
	});
});
