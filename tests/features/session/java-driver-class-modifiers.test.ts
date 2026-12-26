import { describe, expect, it } from 'vitest';
import { errorsOf, notesOf, plainValuesOf, useJavaDrivers } from '../../support/java-driver';

const startReady = useJavaDrivers();

describe('Java driver: the advice is true, inside a class it is normal Java', () => {
	it('refuses to assign a final field', async () => {
		const driver = await startReady();
		const messages = await driver.run(
			'class Box {\n    final int a = 1;\n    void set() { a = 5; }\n}',
		);
		const [error] = errorsOf(messages);
		expect(error).toMatchObject({ kind: 'CompileError', line: 3 });
		expect(error?.text).toContain('cannot assign a value to final variable a');
	});

	const countWith = (modifier: string) =>
		[
			`class Counter { private int n; ${modifier} void inc() { n++; } int get() { return n; } }`,
			'Counter counter = new Counter();',
			'Thread[] workers = new Thread[8];',
			'for (int i = 0; i < 8; i++) {',
			'    workers[i] = new Thread(() -> { for (int j = 0; j < 100000; j++) counter.inc(); });',
			'    workers[i].start();',
			'}',
			'for (Thread worker : workers) worker.join();',
			'counter.get()',
		].join('\n');

	it('counts every increment of 8 threads with a synchronized method', async () => {
		const driver = await startReady();
		const messages = await driver.run(countWith('synchronized'));
		expect(errorsOf(messages)).toEqual([]);
		expect(plainValuesOf(messages)).toEqual(['800000']);
		expect(notesOf(messages)).toEqual([]);
	});

	it('loses increments without synchronized, in at least one of five tries', async () => {
		const driver = await startReady();
		let lost = false;
		for (let attempt = 0; attempt < 5 && !lost; attempt++) {
			const messages = await driver.run(countWith(''));
			expect(errorsOf(messages)).toEqual([]);
			lost = plainValuesOf(messages)[0] !== '800000';
		}
		expect(lost).toBe(true);
	});

	it('lets a thread stop a loop of another thread with a volatile field', async () => {
		const driver = await startReady();
		const messages = await driver.run(
			[
				'class Flag { volatile boolean stop; }',
				'Flag flag = new Flag();',
				'long deadline = System.nanoTime() + 5_000_000_000L;',
				'boolean[] stoppedByFlag = new boolean[1];',
				'Thread looper = new Thread(() -> {',
				'    while (!flag.stop && System.nanoTime() < deadline) { }',
				'    stoppedByFlag[0] = flag.stop;',
				'});',
				'looper.start();',
				'Thread.sleep(200);',
				'flag.stop = true;',
				'looper.join(6000);',
				'stoppedByFlag[0] && !looper.isAlive()',
			].join('\n'),
		);
		expect(errorsOf(messages)).toEqual([]);
		expect(plainValuesOf(messages)).toEqual(['true']);
		expect(notesOf(messages)).toEqual([]);
	});
});
