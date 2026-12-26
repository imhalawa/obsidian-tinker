import { describe, expect, it } from 'vitest';
import { planBatch } from '../../../src/features/commands/plan-batch';
import { defaultLanguages } from '../../../src/features/language-map';

const languages = defaultLanguages('linux');
const note = [
	'# T', // 0
	'```java', // 1
	'int a = 1;', // 2
	'```', // 3
	'text', // 4
	'```python', // 5
	'print(1)', // 6
	'```', // 7
	'```java', // 8
	'package x;', // 9
	'```', // 10
	'```java', // 11
	'int b = 2;', // 12
	'```', // 13
	'```mermaid', // 14
	'graph TD',
	'```',
].join('\n');

const plan = (mode: 'all' | 'above' | 'below', line: number, shareJava = true) =>
	planBatch(note, line, mode, languages, shareJava);

describe('planBatch', () => {
	it('lists the Java blocks of the note in order and counts the skipped ones', () => {
		const result = plan('all', 0);
		expect(result.blocks.map((block) => block.index)).toEqual([0, 3]);
		expect(result.blocks[0]).toEqual({ index: 0, language: 'java', code: 'int a = 1;' });
		// The Python block and the block with a package line. Mermaid is not a block of Tinker.
		expect(result.skipped).toBe(2);
	});

	it('takes the blocks above the cursor and the one it is in', () => {
		expect(plan('above', 12).blocks.map((block) => block.index)).toEqual([0, 3]);
		expect(plan('above', 2).blocks.map((block) => block.index)).toEqual([0]);
		expect(plan('above', 2).skipped).toBe(0);
	});

	it('takes the blocks above a cursor that is in text, without any block below it', () => {
		expect(plan('above', 4).blocks.map((block) => block.index)).toEqual([0]);
	});

	it('takes the block under the cursor and the ones below', () => {
		expect(plan('below', 12).blocks.map((block) => block.index)).toEqual([3]);
		expect(plan('below', 4).blocks.map((block) => block.index)).toEqual([3]);
		expect(plan('below', 4).skipped).toBe(2);
	});

	it('runs nothing when Java sharing is off', () => {
		const result = plan('all', 0, false);
		expect(result.blocks).toEqual([]);
		expect(result.skipped).toBe(4);
	});
});
