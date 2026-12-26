import { describe, expect, it } from 'vitest';
import { findFences } from '../../../src/features/blocks';

describe('findFences', () => {
	it('finds one fenced block with its language, body and lines', () => {
		const note = ['# Title', '```java', 'int a = 1;', 'int b = 2;', '```', 'after'].join('\n');
		expect(findFences(note)).toEqual([
			{
				language: 'java',
				infoString: 'java',
				body: 'int a = 1;\nint b = 2;',
				openLine: 1,
				closeLine: 4,
				prefix: '',
			},
		]);
	});

	it('returns nothing for a note without fences', () => {
		expect(findFences('just text\nmore text')).toEqual([]);
	});

	it('returns nothing for an empty note', () => {
		expect(findFences('')).toEqual([]);
	});

	it('numbers blocks by position', () => {
		const note = '```go\na\n```\n\n```python\nb\n```';
		expect(findFences(note).map((fence) => [fence.language, fence.openLine])).toEqual([
			['go', 0],
			['python', 4],
		]);
	});

	it('keeps only the first word of the info string as the language', () => {
		const [fence] = findFences('```Java {cmd=rm -rf /} title="x"\nx\n```');
		expect(fence?.language).toBe('java');
		expect(fence?.infoString).toBe('Java {cmd=rm -rf /} title="x"');
	});

	it('gives an empty language to a fence without an info string', () => {
		expect(findFences('```\nx\n```')[0]?.language).toBe('');
	});

	it('accepts tilde fences', () => {
		expect(findFences('~~~go\nx\n~~~')[0]?.language).toBe('go');
	});

	it('needs a closing fence at least as long as the opening one', () => {
		expect(findFences('````java\n```\nx\n````')[0]?.body).toBe('```\nx');
	});

	it('does not close a backtick fence with tildes', () => {
		expect(findFences('```java\nx\n~~~\ny\n```')[0]?.body).toBe('x\n~~~\ny');
	});

	it('ignores a fence that is never closed', () => {
		expect(findFences('```java\nint a;')).toEqual([]);
	});

	it('does not treat a closing fence with text after it as a close', () => {
		expect(findFences('```java\nx\n``` more\n```')[0]?.body).toBe('x\n``` more');
	});

	it('handles windows line endings', () => {
		expect(findFences('```java\r\nx\r\n```\r\n')[0]?.body).toBe('x');
	});

	it('returns an empty body for an empty block', () => {
		expect(findFences('```java\n```')[0]?.body).toBe('');
	});

	it('removes the list indent from the body and records it as the prefix', () => {
		const note = '- item\n    ```python\n    print(1)\n      nested\n    ```';
		const [fence] = findFences(note);
		expect(fence?.prefix).toBe('    ');
		expect(fence?.body).toBe('print(1)\n  nested');
	});

	it('removes quote markers from blocks inside callouts', () => {
		const note = '> [!note]\n> ```go\n> fmt.Println(1)\n> ```';
		const [fence] = findFences(note);
		expect(fence?.prefix).toBe('> ');
		expect(fence?.body).toBe('fmt.Println(1)');
		expect(fence?.openLine).toBe(1);
		expect(fence?.closeLine).toBe(3);
	});

	it('ignores a backtick fence whose info string contains a backtick', () => {
		expect(findFences('```java`x\nbody\n```')).toEqual([]);
	});

	it('keeps an empty line inside an indented block empty', () => {
		const note = '  ```python\n  a\n\n  b\n  ```';
		expect(findFences(note)[0]?.body).toBe('a\n\nb');
	});

	it('removes quote markers from a body line that lost its exact prefix', () => {
		const note = '> ```go\n>x\n> ```';
		expect(findFences(note)[0]?.body).toBe('x');
	});

	it('does not close a plain fence on a quoted fence line in its body', () => {
		const fences = findFences(['```md', '> ```', 'text', '```'].join('\n'));
		expect(fences).toHaveLength(1);
		expect(fences[0]).toMatchObject({ body: '> ```\ntext', closeLine: 3 });
	});

	it('does not close a fence on a line indented four or more spaces', () => {
		const fences = findFences(['```', '    ```', 'x', '```'].join('\n'));
		expect(fences).toHaveLength(1);
		expect(fences[0]).toMatchObject({ body: '    ```\nx', closeLine: 3 });
	});

	it('removes at most the opening indent and keeps a leading > in a plain list block', () => {
		const note = ['- item', '    ```python', '\t\tx = 1', '  y = 2', '  > z', '    ```'].join(
			'\n',
		);
		expect(findFences(note)[0]?.body).toBe('\tx = 1\ny = 2\n> z');
	});

	it('closes a quoted fence with a quoted closing line', () => {
		const fences = findFences(['> ```js', '> a', '> ```'].join('\n'));
		expect(fences[0]).toMatchObject({ language: 'js', body: 'a', closeLine: 2 });
	});

	it('measures a tab up to the next multiple of four columns', () => {
		const note = ['- item', '  ```py', 'x', ' \t ```'].join('\n');
		expect(findFences(note)[0]).toMatchObject({ body: 'x', closeLine: 3 });
	});

	it('keeps the columns of a tab that is only partly removed as spaces', () => {
		const note = ['- item', '  ```py', '\tx', '  ```'].join('\n');
		expect(findFences(note)[0]?.body).toBe('  x');
	});
});
