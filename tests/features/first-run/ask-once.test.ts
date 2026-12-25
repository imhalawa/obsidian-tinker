import { describe, expect, it } from 'vitest';
import { createAskOnce } from '../../../src/features/first-run';

function setup(answer: boolean, remember: () => Promise<void> = () => Promise.resolve()) {
	let accepted = false;
	let asked = 0;
	let failed = 0;
	let release: () => void = () => undefined;
	const gate = new Promise<void>((resolve) => (release = resolve));
	const askOnce = createAskOnce(
		() => accepted,
		async () => {
			asked++;
			await gate;
			return answer;
		},
		async () => {
			await remember();
			accepted = true;
		},
		() => void failed++,
	);
	return {
		askOnce,
		asked: () => asked,
		failed: () => failed,
		release,
		isAccepted: () => accepted,
	};
}

describe('createAskOnce', () => {
	it('asks once when run is pressed twice at the same time', async () => {
		const { askOnce, asked, release } = setup(true);
		const first = askOnce();
		const second = askOnce();
		release();
		expect(await first).toBe(true);
		expect(await second).toBe(true);
		expect(asked()).toBe(1);
	});

	it('does not ask again once accepted', async () => {
		const { askOnce, asked, release } = setup(true);
		const first = askOnce();
		release();
		await first;
		expect(await askOnce()).toBe(true);
		expect(asked()).toBe(1);
	});

	it('asks again after a refusal', async () => {
		const { askOnce, asked, release } = setup(false);
		const first = askOnce();
		release();
		expect(await first).toBe(false);
		await askOnce();
		expect(asked()).toBe(2);
	});

	it('still lets the run happen when the answer cannot be saved', async () => {
		const { askOnce, failed, release } = setup(true, () => Promise.reject(new Error('disk')));
		const first = askOnce();
		release();
		expect(await first).toBe(true);
		expect(failed()).toBe(1);
	});
});
