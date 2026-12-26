import { describe, expect, it } from 'vitest';
import type { FromDriverMessage } from '../../../src/features/session';
import {
	doneOf,
	errorsOf,
	outOf,
	plainValuesOf,
	typesOf,
	useJavaDrivers,
	type JavaDriver,
} from '../../support/java-driver';

const startReady = useJavaDrivers();

/** Starts a block, answers each `need-input` with the next line, and returns what came after the run message. */
async function runWithInput(
	driver: JavaDriver,
	code: string,
	lines: readonly string[],
): Promise<FromDriverMessage[]> {
	const since = driver.messages.length;
	const id = `input-${String(since)}`;
	driver.send({ type: 'run', id, code });
	let cursor = since;
	for (const text of lines) {
		const asked = await driver.waitFor((message) => message.type === 'need-input', cursor);
		cursor = driver.messages.indexOf(asked) + 1;
		driver.send({ type: 'input', text });
	}
	await driver.waitFor((message) => message.type === 'done' && message.id === id, since);
	return driver.messages.slice(since);
}

const needsOf = (messages: readonly FromDriverMessage[]) =>
	messages.filter((message) => message.type === 'need-input').length;

describe('Java driver: input', () => {
	it('asks for a line after the prompt and gives it to a Scanner', async () => {
		const driver = await startReady();
		const messages = await runWithInput(
			driver,
			'System.out.print("Name? ");\nvar name = new Scanner(System.in).nextLine();\nSystem.out.println("Hello " + name);',
			['Ada'],
		);
		expect(typesOf(messages)).toEqual(['out', 'need-input', 'out', 'done']);
		expect(outOf(messages)).toBe('Name? Hello Ada\n');
		expect(doneOf(messages)).toEqual([expect.objectContaining({ ok: true })]);
	});

	it('works with a new Scanner in each block', async () => {
		const driver = await startReady();
		const first = await runWithInput(driver, 'new Scanner(System.in).nextLine()', ['one']);
		const second = await runWithInput(driver, 'new Scanner(System.in).nextLine()', ['two']);
		expect(plainValuesOf(first)).toEqual(['"one"']);
		expect(plainValuesOf(second)).toEqual(['"two"']);
	});

	it('works with a Scanner kept in a variable across blocks', async () => {
		const driver = await startReady();
		await driver.run('var sc = new Scanner(System.in);');
		const first = await runWithInput(driver, 'sc.nextLine()', ['one']);
		const second = await runWithInput(driver, 'sc.nextLine()', ['two']);
		expect(plainValuesOf(first)).toEqual(['"one"']);
		expect(plainValuesOf(second)).toEqual(['"two"']);
	});

	it('works with a BufferedReader', async () => {
		const driver = await startReady();
		const messages = await runWithInput(
			driver,
			'var reader = new BufferedReader(new InputStreamReader(System.in));\nreader.readLine()',
			['from a reader'],
		);
		expect(plainValuesOf(messages)).toEqual(['"from a reader"']);
	});

	it('reads several numbers from one line without asking again', async () => {
		const driver = await startReady();
		const messages = await runWithInput(
			driver,
			'var sc = new Scanner(System.in);\nint a = sc.nextInt();\nint b = sc.nextInt();\na * b',
			['6 7'],
		);
		expect(needsOf(messages)).toBe(1);
		expect(plainValuesOf(messages)).toEqual(['42']);
	});

	it('asks once for each line the code reads', async () => {
		const driver = await startReady();
		const messages = await runWithInput(
			driver,
			'var sc = new Scanner(System.in);\nint total = 0;\nfor (int i = 0; i < 4; i++) total += sc.nextInt();\ntotal',
			['1', '2', '3', '4'],
		);
		expect(needsOf(messages)).toBe(4);
		expect(plainValuesOf(messages)).toEqual(['10']);
	});

	it('reads single bytes of System.in', async () => {
		const driver = await startReady();
		const messages = await runWithInput(driver, 'System.in.read() + " " + System.in.read()', [
			'A',
		]);
		expect(plainValuesOf(messages)).toEqual(['"65 10"']);
	});

	it('reads text with accents and emoji, also from a long line', async () => {
		const driver = await startReady();
		const text = `héllo ✓ 😀 ${'é'.repeat(5000)}`;
		const messages = await runWithInput(
			driver,
			'var line = new BufferedReader(new InputStreamReader(System.in)).readLine();\nline.length() + " " + line.substring(0, 10)',
			[text],
		);
		expect(plainValuesOf(messages)).toEqual([`"${String(text.length)} héllo ✓ 😀"`]);
	});

	it('uses a line that Tinker sent before the code asked for it', async () => {
		const driver = await startReady();
		driver.send({ type: 'input', text: 'early' });
		const messages = await driver.run('new Scanner(System.in).nextLine()');
		expect(plainValuesOf(messages)).toEqual(['"early"']);
		expect(needsOf(messages)).toBe(0);
	});

	it('shows text that another thread prints while the code waits for input', async () => {
		const driver = await startReady();
		const since = driver.messages.length;
		driver.send({
			type: 'run',
			id: 'busy',
			code: [
				'var ticker = new Thread(() -> {',
				'    for (int i = 0; i < 20; i++) {',
				'        System.out.println("tick " + i);',
				'        try { Thread.sleep(100); } catch (InterruptedException e) {}',
				'    }',
				'});',
				'ticker.start();',
				'new Scanner(System.in).nextLine()',
			].join('\n'),
		});
		await driver.waitFor((message) => message.type === 'need-input', since);
		await driver.waitFor(
			(message) => message.type === 'out' && message.text.includes('tick 12'),
			since,
		);
		driver.send({ type: 'input', text: 'late' });
		await driver.waitFor((message) => message.type === 'done', since);
		expect(plainValuesOf(driver.messages.slice(since))).toEqual(['"late"']);
	});

	it('drops lines the code did not read when the block ends', async () => {
		const driver = await startReady();
		const since = driver.messages.length;
		driver.send({ type: 'run', id: 'a', code: 'new Scanner(System.in).nextLine()' });
		await driver.waitFor((message) => message.type === 'need-input', since);
		driver.send({ type: 'input', text: 'first' });
		driver.send({ type: 'input', text: 'unused' });
		await driver.waitFor((message) => message.type === 'done', since);
		const messages = await runWithInput(driver, 'new Scanner(System.in).nextLine()', [
			'second',
		]);
		expect(plainValuesOf(messages)).toEqual(['"second"']);
		expect(needsOf(messages)).toBe(1);
	});
});

describe('Java driver: end of input', () => {
	it('lets hasNextLine say false', async () => {
		const driver = await startReady();
		const since = driver.messages.length;
		driver.send({ type: 'run', id: 'eof', code: 'new Scanner(System.in).hasNextLine()' });
		await driver.waitFor((message) => message.type === 'need-input', since);
		driver.send({ type: 'end-input' });
		await driver.waitFor((message) => message.type === 'done', since);
		expect(plainValuesOf(driver.messages.slice(since))).toEqual(['false']);
	});

	it('ends a read with the exception a Scanner throws at the end', async () => {
		const driver = await startReady();
		const since = driver.messages.length;
		driver.send({ type: 'run', id: 'eof', code: 'new Scanner(System.in).nextLine()' });
		await driver.waitFor((message) => message.type === 'need-input', since);
		driver.send({ type: 'end-input' });
		await driver.waitFor((message) => message.type === 'done', since);
		const [error] = errorsOf(driver.messages.slice(since));
		expect(error).toMatchObject({ kind: 'NoSuchElementException', line: 1 });
		expect(error?.text.split('\n')[0]).toBe('NoSuchElementException: No line found');
	});

	it('gives readLine null at the end', async () => {
		const driver = await startReady();
		const since = driver.messages.length;
		driver.send({
			type: 'run',
			id: 'eof',
			code: 'new BufferedReader(new InputStreamReader(System.in)).readLine()',
		});
		await driver.waitFor((message) => message.type === 'need-input', since);
		driver.send({ type: 'end-input' });
		await driver.waitFor((message) => message.type === 'done', since);
		expect(plainValuesOf(driver.messages.slice(since))).toEqual(['null']);
	});

	it('asks again in the next block, so input works after an end', async () => {
		const driver = await startReady();
		const since = driver.messages.length;
		driver.send({ type: 'run', id: 'eof', code: 'System.in.read()' });
		await driver.waitFor((message) => message.type === 'need-input', since);
		driver.send({ type: 'end-input' });
		await driver.waitFor((message) => message.type === 'done', since);
		expect(plainValuesOf(driver.messages.slice(since))).toEqual(['-1']);
		const messages = await runWithInput(driver, 'new Scanner(System.in).nextLine()', ['back']);
		expect(plainValuesOf(messages)).toEqual(['"back"']);
	});
});
