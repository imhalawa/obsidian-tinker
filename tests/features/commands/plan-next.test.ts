import { describe, expect, it } from 'vitest';
import { planRunNext } from '../../../src/features/commands/plan-next';
import { defaultLanguages } from '../../../src/features/language-map';

const languages = defaultLanguages('linux');
const note = [
	'# T',
	'```java',
	'int a;',
	'```',
	'text',
	'```mermaid',
	'x',
	'```',
	'```python',
	'print(1)',
	'```',
].join('\n');

describe('planRunNext', () => {
	it('returns the block under the cursor and the first code line of the next runnable block', () => {
		expect(planRunNext(note, 2, languages)).toEqual({
			index: 0,
			language: 'java',
			code: 'int a;',
			nextLine: 9,
		});
	});

	it('has no next line after the last block', () => {
		expect(planRunNext(note, 9, languages)?.nextLine).toBeNull();
	});

	it('is null outside a runnable block', () => {
		expect(planRunNext(note, 4, languages)).toBeNull();
		expect(planRunNext(note, 6, languages)).toBeNull();
	});
});
