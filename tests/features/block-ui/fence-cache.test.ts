import { describe, expect, it } from 'vitest';
import { fencesOf } from '../../../src/features/block-ui/fence-cache';

describe('fencesOf', () => {
	it('parses a note once for the bars and the line numbers', () => {
		const note = 'a\n```python\nx\n```\n';
		expect(fencesOf(note)).toBe(fencesOf(`${note}`));
	});

	it('parses again when the note changes', () => {
		const first = fencesOf('```python\nx\n```\n');
		const second = fencesOf('```python\ny\n```\n```go\nz\n```\n');
		expect(second).not.toBe(first);
		expect(second).toHaveLength(2);
	});
});
