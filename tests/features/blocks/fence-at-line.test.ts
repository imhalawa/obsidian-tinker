import { describe, expect, it } from 'vitest';
import { fenceAtLine, findFences } from '../../../src/features/blocks';

const note = ['text', '```java', 'a', '```', 'gap', '```go', 'b', '```'].join('\n');
const fences = findFences(note);

describe('fenceAtLine', () => {
	it.each([
		['the opening fence line', 1, 0, 1, 3],
		['a line inside the block', 2, 0, 1, 3],
		['the closing fence line', 3, 0, 1, 3],
		['the second block', 6, 1, 5, 7],
	])('finds the block for %s', (_name, line, index, openLine, closeLine) => {
		const found = fenceAtLine(fences, line);
		expect(found?.index).toBe(index);
		expect(found?.fence).toMatchObject({ openLine, closeLine });
	});

	it.each([
		['text before a block', 0],
		['text between blocks', 4],
		['a line past the end', 20],
		['a negative line', -1],
	])('finds nothing for %s', (_name, line) => {
		expect(fenceAtLine(fences, line)).toBeNull();
	});
});
