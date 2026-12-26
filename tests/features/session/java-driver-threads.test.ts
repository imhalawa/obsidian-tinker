import { describe, expect, it } from 'vitest';
import {
	doneOf,
	errorsOf,
	javaMajorVersion,
	outOf,
	plainValuesOf,
	useJavaDrivers,
	useSharedJavaDriver,
} from '../../support/java-driver';

const startReady = useJavaDrivers();

// Virtual threads are final in Java 21. The driver itself runs on Java 11 and newer.
const hasVirtualThreads = javaMajorVersion() >= 21;

describe('Java driver: threads that end with the block', () => {
	const shared = useSharedJavaDriver();

	it.each([
		[
			'a platform thread and join',
			'var t = new Thread(() -> System.out.print("from thread"));\nt.start();\nt.join();',
			'from thread',
		],
	])('runs %s', async (_name, code, expected) => {
		const driver = shared();
		const messages = await driver.run(code);
		expect(errorsOf(messages)).toEqual([]);
		expect(outOf(messages)).toBe(expected);
	});

	describe.skipIf(!hasVirtualThreads)('virtual threads', () => {
		it.each([
			[
				'a virtual thread',
				'Thread.ofVirtual().start(() -> System.out.print("virtual " + Thread.currentThread().isVirtual())).join();',
				'virtual true',
			],
			[
				'startVirtualThread',
				'Thread.startVirtualThread(() -> System.out.print("started")).join();',
				'started',
			],
		])('runs %s', async (_name, code, expected) => {
			const driver = shared();
			const messages = await driver.run(code);
			expect(errorsOf(messages)).toEqual([]);
			expect(outOf(messages)).toBe(expected);
		});

		it('runs a virtual thread executor', async () => {
			const driver = shared();
			const messages = await driver.run(
				'try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {\n    for (int i = 0; i < 3; i++) { int n = i; pool.submit(() -> System.out.print("v" + n + ";")); }\n}',
			);
			expect(errorsOf(messages)).toEqual([]);
			expect(outOf(messages).split(';').sort().join(';')).toBe(';v0;v1;v2');
		});
	});

	it('gets the results of tasks from a fixed thread pool', async () => {
		const driver = shared();
		const messages = await driver.run(
			[
				'var pool = Executors.newFixedThreadPool(4);',
				'var tasks = new ArrayList<Callable<Integer>>();',
				'for (int i = 1; i <= 10; i++) { int n = i; tasks.add(() -> n * n); }',
				'int total = 0;',
				'for (var future : pool.invokeAll(tasks)) total += future.get();',
				'pool.shutdown();',
				'pool.awaitTermination(5, TimeUnit.SECONDS);',
				'total',
			].join('\n'),
		);
		expect(errorsOf(messages)).toEqual([]);
		expect(plainValuesOf(messages)).toEqual(['385']);
	});

	it('runs a chain of CompletableFuture and a parallel stream', async () => {
		const driver = shared();
		const messages = await driver.run(
			[
				'var future = CompletableFuture.supplyAsync(() -> 20).thenApply(x -> x + 1).thenCombine(CompletableFuture.supplyAsync(() -> 21), Integer::sum);',
				'future.join() + " " + IntStream.rangeClosed(1, 1000).parallel().sum()',
			].join('\n'),
		);
		expect(plainValuesOf(messages)).toEqual(['"42 500500"']);
	});

	it('keeps every line whole when many threads print at once', async () => {
		const driver = shared();
		const messages = await driver.run(
			[
				'var threads = new ArrayList<Thread>();',
				'for (int t = 0; t < 20; t++) {',
				'    int id = t;',
				'    threads.add(new Thread(() -> { for (int i = 0; i < 200; i++) System.out.println("thread " + id + " line " + i); }));',
				'}',
				'threads.forEach(Thread::start);',
				'for (var thread : threads) thread.join();',
			].join('\n'),
		);
		const lines = outOf(messages)
			.split('\n')
			.filter((line) => line !== '');
		expect(lines).toHaveLength(4000);
		for (const line of lines) expect(line).toMatch(/^thread \d+ line \d+$/);
		expect(new Set(lines).size).toBe(4000);
	});

	it('counts without losing updates when threads use an AtomicInteger', async () => {
		const driver = shared();
		const messages = await driver.run(
			'import java.util.concurrent.atomic.*;\nvar count = new AtomicInteger();\nvar pool = Executors.newFixedThreadPool(8);\nfor (int i = 0; i < 1000; i++) pool.submit(count::incrementAndGet);\npool.shutdown();\npool.awaitTermination(5, TimeUnit.SECONDS);\ncount.get()',
		);
		expect(errorsOf(messages)).toEqual([]);
		expect(plainValuesOf(messages)).toEqual(['1000']);
	});
});

describe('Java driver: threads that outlive the block', () => {
	it('keeps a thread running after the block ends, and sends its text later', async () => {
		const driver = await startReady();
		const since = driver.messages.length;
		driver.send({
			type: 'run',
			id: 'spawn',
			code: 'new Thread(() -> {\n    try { Thread.sleep(600); } catch (InterruptedException e) {}\n    System.out.println("late");\n}).start();\n"returned"',
		});
		await driver.waitFor((message) => message.type === 'done', since);
		expect(outOf(driver.messages.slice(since))).toBe('');
		const late = await driver.waitFor(
			(message) => message.type === 'out' && message.text.includes('late'),
			since,
		);
		expect(late).toMatchObject({ type: 'out', stream: 'stdout', text: 'late\n' });
		expect(plainValuesOf(driver.messages.slice(since))).toEqual(['"returned"']);
	});

	it.skipIf(!hasVirtualThreads)(
		'keeps a virtual thread and an executor running, and a later block can stop them',
		async () => {
			const driver = await startReady();
			await driver.run(
				[
					'var ticker = Executors.newSingleThreadScheduledExecutor();',
					'ticker.scheduleAtFixedRate(() -> System.out.println("tick"), 0, 100, TimeUnit.MILLISECONDS);',
					'import java.util.concurrent.atomic.*;',
					'var counter = new AtomicInteger();',
					'Thread.ofVirtual().start(() -> { while (true) { counter.incrementAndGet(); try { Thread.sleep(50); } catch (InterruptedException e) { return; } } });',
				].join('\n'),
			);
			const first = await driver.waitFor(
				(message) => message.type === 'out' && message.text.includes('tick'),
			);
			const after = driver.messages.indexOf(first) + 1;
			await driver.waitFor(
				(message) => message.type === 'out' && message.text.includes('tick'),
				after,
			);
			const messages = await driver.run('ticker.shutdownNow();\ncounter.get() > 0');
			expect(plainValuesOf(messages)).toEqual(['true']);
			expect(doneOf(messages)).toEqual([expect.objectContaining({ ok: true })]);
		},
	);

	it('does not stop a thread of an earlier block when a later block is interrupted', async () => {
		const driver = await startReady();
		await driver.run(
			'import java.util.concurrent.atomic.*;\nvar ticks = new AtomicInteger();\nvar worker = new Thread(() -> { while (true) { ticks.incrementAndGet(); try { Thread.sleep(20); } catch (InterruptedException e) { return; } } });\nworker.setDaemon(true);\nworker.start();',
		);
		const since = driver.messages.length;
		driver.send({
			type: 'run',
			id: 'spin',
			code: 'System.out.println("started");\nwhile (true) {}',
		});
		await driver.waitFor(
			(message) => message.type === 'out' && message.text.includes('started'),
			since,
		);
		driver.send({ type: 'interrupt' });
		await driver.waitFor((message) => message.type === 'done', since);
		const first = await driver.run('ticks.get()');
		await new Promise((resolve) => setTimeout(resolve, 300));
		const second = await driver.run('ticks.get()');
		expect(Number(plainValuesOf(second)[0])).toBeGreaterThan(Number(plainValuesOf(first)[0]));
		expect(plainValuesOf(await driver.run('worker.isAlive()'))).toEqual(['true']);
	});
});
