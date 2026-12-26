import { Text } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import { javaPlace } from '../../../src/features/editor-help/java-place';

/** The place at the `|` of the note. */
function at(marked: string) {
	const doc = Text.of(marked.replace('|', '').split('\n'));
	return javaPlace(doc, marked.indexOf('|'), 'java');
}

describe('javaPlace', () => {
	it('asks about the blocks up to this one, at the place in them', () => {
		const place = at('```java\nint a;\n```\nProse\n```java\nint b;\nf(a|);\n```\n');

		expect(place?.request).toEqual({
			text: 'int a;\nint b;\nf(a);',
			startLines: [0, 1],
			position: { line: 2, character: 3 },
		});
		expect(place).toMatchObject({ code: 'int b;\nf(a);', offset: 10 });
	});

	it('counts without the indent of a list, and finds an offset of the code in the note', () => {
		const marked = '- Item\n\n  ```java\n  int b;\n  f(|\n  ```\n';
		const place = at(marked);

		expect(place?.request.position).toEqual({ line: 1, character: 2 });
		expect(place?.noteOffset(8)).toBe(marked.indexOf('(|'));
	});

	it.each(['Pro|se\n```java\nint a;\n```', '```ja|va\nint a;\n```', '```python\nf(|\n```'])(
		'gives nothing for %j',
		(marked) => {
			expect(at(marked)).toBeNull();
		},
	);
});
