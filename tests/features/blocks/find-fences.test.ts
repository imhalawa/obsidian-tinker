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
		const note = ['- item', '  ```py', '  x', ' \t ```'].join('\n');
		expect(findFences(note)[0]).toMatchObject({ body: 'x', closeLine: 3 });
	});

	it('keeps the columns of a tab that is only partly removed as spaces', () => {
		const note = ['- item', '  ```py', '\tx', '  ```'].join('\n');
		expect(findFences(note)[0]?.body).toBe('  x');
	});

	it('opens a fence on the same line as a bullet marker', () => {
		const [fence] = findFences('- ~~~python\n  print(1)\n  ~~~');
		expect(fence).toMatchObject({
			language: 'python',
			prefix: '- ',
			body: 'print(1)',
			openLine: 0,
			closeLine: 2,
		});
	});

	it('opens a fence on the same line as a numbered marker', () => {
		const [fence] = findFences('1. ```python\n   print(1)\n   ```');
		expect(fence).toMatchObject({ language: 'python', prefix: '1. ', body: 'print(1)' });
	});

	it('does not treat a fence indented four columns outside a list as a fence', () => {
		expect(findFences('    ```js\nx\n    ```')).toEqual([]);
		expect(findFences('text\n\n\t```js\nx\n```')).toEqual([]);
	});

	it('does not treat a fence indented four columns inside a quote as a fence', () => {
		expect(findFences('>     ```js\n> x\n> ```')).toEqual([]);
	});

	it('still opens a fence indented more than three columns inside a list item', () => {
		expect(findFences('- item\n\n    ```js\n    x\n    ```')).toHaveLength(1);
	});

	it('ends a list at an unindented paragraph after a blank line', () => {
		expect(findFences('- item\n\ntext\n    ```js\n    x\n    ```')).toEqual([]);
	});

	it('keeps a list open through a lazy continuation line', () => {
		expect(findFences('- item\ntext\n    ```js\n    x\n    ```')).toHaveLength(1);
	});

	it('measures the closing fence limit from the list item indent', () => {
		const note = ['- item', '    ```py', '    a', '       ```', '    ```'].join('\n');
		expect(findFences(note)[0]).toMatchObject({ body: 'a\n   ```', closeLine: 4 });
	});

	it('measures the closing fence limit from the quote, not from the opening indent', () => {
		const note = ['>   ```js', '> a', '>     ```', '> ```'].join('\n');
		expect(findFences(note)[0]).toMatchObject({ body: 'a\n  ```', closeLine: 3 });
	});

	it('stops looking for the closing fence where the quote ends', () => {
		expect(findFences(['> ```js', '> a', '', '> ```'].join('\n'))).toEqual([]);
	});

	it('finds a later block after a quoted fence that the quote ended', () => {
		const note = ['> ```js', '> a', 'text', '```go', 'b', '```'].join('\n');
		expect(findFences(note).map((fence) => fence.language)).toEqual(['go']);
	});

	it('stops at a quote that is less deep than the opening line', () => {
		const note = ['> > ```js', '> > a', '> text', '> > ```'].join('\n');
		expect(findFences(note)).toEqual([]);
	});

	it('keeps an unclosed outer fence open to the end of the note', () => {
		const note = ['````md', '```js', 'x', '```', 'more'].join('\n');
		expect(findFences(note)).toEqual([]);
	});

	it('does not find fences inside an unclosed fence of another kind', () => {
		expect(findFences('~~~\n```js\nx\n```')).toEqual([]);
	});

	it('gives up quickly on a long run of quote markers that has no fence', () => {
		expect(findFences(`${'> '.repeat(40)}text`)).toEqual([]);
	});

	it('counts a tab before the list marker by columns', () => {
		const note = ['- a', '\t-\titem', '\t\t```js', '\t\tx', '\t\t   ```'].join('\n');
		expect(findFences(note)).toHaveLength(1);
	});

	it('does not treat a fence five spaces after a list marker as a fence', () => {
		expect(findFences('-     ```js\n      x\n      ```')).toEqual([]);
	});

	it('still opens a fence four spaces after a list marker', () => {
		expect(findFences('-    ```js\n     x\n     ```')).toHaveLength(1);
	});

	it('uses one column of padding for an empty bullet item with trailing spaces', () => {
		const note = '-    \n    ```python\n    print(1)\n    ```';
		expect(findFences(note)).toHaveLength(1);
	});

	it('uses one column of padding for an empty ordered item with trailing spaces', () => {
		const note = '1.   \n    ```python\n    print(1)\n    ```';
		expect(findFences(note)).toHaveLength(1);
	});

	it('ends a fence at the end of its list item and finds the next block', () => {
		const note = '- ```js\n  x\n\n- item\n\n```go\ny\n```';
		expect(findFences(note)).toMatchObject([
			{ language: 'go', body: 'y', openLine: 5, closeLine: 7 },
		]);
	});

	it('ends a list after a closed fence and a plain line', () => {
		const note = [
			'- item',
			'  ```js',
			'  x',
			'  ```',
			'text',
			'    ```js',
			'    y',
			'    ```',
		].join('\n');
		expect(findFences(note).map((fence) => fence.openLine)).toEqual([1]);
	});

	it.each([
		['a heading', '# Head'],
		['a thematic break of dashes', '---'],
		['a thematic break of spaced stars', '* * *'],
		['a fence at column zero', '```text\nz\n```'],
	])('ends a list at %s', (_name, ending) => {
		const note = `- item\n${ending}\n    \`\`\`js\n    x\n    \`\`\``;
		expect(findFences(note).map((fence) => fence.language)).toEqual(
			ending.startsWith('```') ? ['text'] : [],
		);
	});

	it('keeps a list open at a heading that sits inside the item', () => {
		expect(findFences('- item\n  # Head\n    ```js\n    x\n    ```')).toHaveLength(1);
	});

	it('ends a quoted list at an unquoted blank line', () => {
		const note = ['> - item', '', '>     ```python', '>     print(1)', '>     ```'].join('\n');
		expect(findFences(note)).toEqual([]);
	});

	it('keeps a quoted list open at a quoted blank line', () => {
		const note = ['> - item', '>', '>     ```python', '>     print(1)', '>     ```'].join('\n');
		expect(findFences(note)).toHaveLength(1);
	});

	it('finds a fence opened in a quote on a list marker line', () => {
		const note = ['- > ```python', '  > print(1)', '  > ```'].join('\n');
		expect(findFences(note)).toMatchObject([
			{ language: 'python', body: 'print(1)', openLine: 0, closeLine: 2, prefix: '- > ' },
		]);
	});

	it('finds a fence in a quote inside a list item', () => {
		const note = ['- item', '  > ```python', '  > print(1)', '  > ```'].join('\n');
		expect(findFences(note)).toMatchObject([{ body: 'print(1)', openLine: 1, closeLine: 3 }]);
	});

	it('strips a list marker that follows a quote inside a list item', () => {
		const note = ['- > - ```python', '  >   print(1)', '  >   ```'].join('\n');
		expect(findFences(note)).toMatchObject([{ body: 'print(1)', openLine: 0, closeLine: 2 }]);
	});

	it('returns to the parent item after a nested item', () => {
		const note = [
			'-   outer',
			'    - inner',
			'',
			'    ```python',
			'    print(1)',
			'    ```',
		].join('\n');
		expect(findFences(note)).toMatchObject([{ body: 'print(1)', openLine: 3, closeLine: 5 }]);
	});

	it('does not start a list at a marker indented four columns outside a list', () => {
		const note = ['    - item', '', '      ```python', '      print(1)', '      ```'].join(
			'\n',
		);
		expect(findFences(note)).toEqual([]);
	});

	it('does not open a fence on a marker line indented four columns outside a list', () => {
		expect(findFences('    - ```python\n      print(1)\n      ```')).toEqual([]);
	});

	it('treats a marker indented four columns past an item as code', () => {
		const note = ['- a', '', '      - b', '', '        ```js', '        x', '        ```'].join(
			'\n',
		);
		expect(findFences(note)).toEqual([]);
	});

	it('attaches a fence on a marker line to the right parent item', () => {
		const note = [
			'- a',
			'  - b',
			'  - ```js',
			'    x',
			'    ```',
			'',
			'    ```py',
			'    y',
			'    ```',
		].join('\n');
		expect(findFences(note).map((fence) => fence.language)).toEqual(['js', 'py']);
	});

	it('keeps the enclosing list after a fence in a quote inside an item', () => {
		const note = [
			'-   item',
			'    > ~~~js',
			'    > x',
			'    > ~~~',
			'',
			'    ~~~python',
			'    y',
			'    ~~~',
		].join('\n');
		expect(findFences(note).map((fence) => fence.language)).toEqual(['js', 'python']);
	});

	it('ends an item whose only content is a heading when text follows', () => {
		expect(findFences('- # Head\ntext\n    ~~~js\n    x\n    ~~~')).toEqual([]);
	});

	it('ends an item whose last content is indented code when text follows', () => {
		expect(findFences('- item\n\n      code\ntext\n    ~~~js\n    x\n    ~~~')).toEqual([]);
	});

	it('still continues an item paragraph with a less indented line', () => {
		expect(findFences('- item\ntext\n    ~~~js\n    x\n    ~~~')).toHaveLength(1);
	});

	it('treats a marker after five spaces as code, not a fence', () => {
		const note = '-     - ```js\n        x\n        ```';
		expect(findFences(note)).toEqual([]);
	});

	it('does not make a list item from an indented top-level fence', () => {
		const note = '  ```js\nx\n  ```\n\n    ```py\ny\n    ```';
		expect(findFences(note).map((fence) => fence.language)).toEqual(['js']);
	});

	it('closes an indented top-level fence only within three columns', () => {
		expect(findFences('  ```js\nx\n     ```')).toEqual([]);
	});

	it('treats a quote marker after four columns as indented code', () => {
		expect(findFences('    > ```js\n    > x\n    > ```')).toEqual([]);
	});

	it('accepts a quote marker after three columns', () => {
		expect(findFences('   > ```js\n   > x\n   > ```')).toHaveLength(1);
	});

	it('does not close a quoted fence with an indented-code line', () => {
		expect(findFences('> ```js\n> x\n    > ```')).toEqual([]);
	});

	it('ends a quoted fence at a body line indented four columns', () => {
		expect(findFences('> ```js\n    > x\n> ```')).toEqual([]);
	});

	it('does not start a list from an indented-code quote line', () => {
		const note = '    > - a\n>     ```js\n>     x\n>     ```';
		expect(findFences(note)).toEqual([]);
	});

	it('measures a quote marker from the list item content', () => {
		const note = '- > ```python\n    > x\n    > ```';
		expect(findFences(note).map((fence) => fence.body)).toEqual(['x']);
	});

	it('ends a fence when a quote marker is four columns past the list item content', () => {
		expect(findFences('- > ```python\n      > x\n      > ```')).toEqual([]);
	});

	it('treats a list marker before a quote after four columns as indented code', () => {
		expect(findFences('    - > ```python\n      > x\n      > ```')).toEqual([]);
	});

	it('accepts a list marker before a quote after three columns', () => {
		const note = '   - > ```python\n     > x\n     > ```';
		expect(findFences(note).map((fence) => fence.body)).toEqual(['x']);
	});

	it('treats a quote marker inside an item as code when its list marker is code', () => {
		expect(findFences('> text\n    - > ```js\n      > x\n      > ```')).toEqual([]);
	});

	it('measures each nested quote marker from the one before it on the current line', () => {
		const note = '> > ```python\n>> print(1)\n>> ```';
		expect(findFences(note).map((fence) => fence.body)).toEqual(['print(1)']);
	});

	it('treats a quote after five spaces of list padding as indented code', () => {
		const note = '-     > ~~~python\n      > print(1)\n      > ~~~';
		expect(findFences(note)).toEqual([]);
	});

	it('sees a heading indented four columns inside a list item as a heading', () => {
		const note = '-   item\n    # Head\ntext\n    ~~~js\n    x\n    ~~~';
		expect(findFences(note)).toEqual([]);
	});

	it('keeps both items when two list markers share one line', () => {
		const note = '- - item\n\n      ~~~python\n      x\n      ~~~';
		expect(findFences(note).map((fence) => fence.body)).toEqual(['x']);
	});

	it('keeps the outer item when a fence opens behind two list markers', () => {
		const note = '-   - ```js\n      x\n      ```\n\n    ~~~python\n    y\n    ~~~';
		expect(findFences(note).map((fence) => fence.language)).toEqual(['js', 'python']);
	});

	it('keeps the list item after a quote nested in it ends', () => {
		const note = '-   item\n    > quoted paragraph\n\n    ~~~python\n    x\n    ~~~';
		expect(findFences(note).map((fence) => fence.body)).toEqual(['x']);
	});

	it('keeps the list item when text continues a quoted paragraph inside it', () => {
		const note = '-   item\n    > quoted\ntext\n    ~~~python\n    x\n    ~~~';
		expect(findFences(note).map((fence) => fence.body)).toEqual(['x']);
	});

	it('keeps the outer item when a quoted fence starts an inner list item', () => {
		const note =
			'-   item\n    > - ~~~js\n    >   x\n    >   ~~~\n\n    ~~~python\n    y\n    ~~~';
		expect(findFences(note).map((fence) => fence.language)).toEqual(['js', 'python']);
	});

	it('drops the list item when a quote starts left of its content', () => {
		const note = '- item\n> quoted\n\n    ~~~python\n    x\n    ~~~';
		expect(findFences(note)).toEqual([]);
	});

	it('keeps an ordered marker that is not one in a paragraph', () => {
		expect(findFences('paragraph\n2. ```python\n   print(1)\n   ```')).toEqual([]);
	});

	it('accepts an ordered marker that is not one after a blank line', () => {
		const note = 'paragraph\n\n2. ```python\n   print(1)\n   ```';
		expect(findFences(note).map((fence) => fence.body)).toEqual(['print(1)']);
	});

	it('accepts an ordered marker one in a paragraph', () => {
		const note = 'paragraph\n1. ```python\n   print(1)\n   ```';
		expect(findFences(note).map((fence) => fence.body)).toEqual(['print(1)']);
	});

	it('keeps an ordered marker that is not one in a quoted paragraph', () => {
		expect(findFences('> paragraph\n> 2. ```python\n>    print(1)\n>    ```')).toEqual([]);
	});

	it('keeps an ordered marker that is not one in a list item paragraph', () => {
		expect(findFences('- a\n  2. ```python\n     x\n     ```')).toEqual([]);
	});

	it('accepts an ordered marker that is not one when it starts a new list beside an item', () => {
		const note = '- a\n2. ```python\n   x\n   ```';
		expect(findFences(note).map((fence) => fence.body)).toEqual(['x']);
	});

	it('does not let an empty list item interrupt a paragraph', () => {
		const note = 'paragraph\n*\n  ```python\n  x\n  ```\n\n    ```js\n    y\n    ```';
		expect(findFences(note).map((fence) => fence.language)).toEqual(['python']);
	});

	it('accepts an ordered marker that is not one after an indented code line', () => {
		const note = '    code\n2. ```python\n   x\n   ```';
		expect(findFences(note).map((fence) => fence.body)).toEqual(['x']);
	});

	describe('against CommonMark', () => {
		const languages = (note: string): string[] =>
			findFences(note).map((fence) => fence.language);

		it('does not find a fence inside an HTML comment', () => {
			expect(languages('<!--\n~~~\n-->\n\n```python\nprint(1)\n```')).toEqual(['python']);
		});

		it('finds a numbered item fence after a setext heading', () => {
			const note = 'Heading\n=======\n2. ```python\n   print(1)\n   ```';
			expect(findFences(note).map((fence) => fence.body)).toEqual(['print(1)']);
		});

		it('finds a fence in a list item in a quote in a list item', () => {
			const note = '- > - item\n  >\n  >     ~~~python\n  >     print(1)\n  >     ~~~';
			expect(findFences(note).map((fence) => fence.body)).toEqual(['print(1)']);
		});

		it('finds a fence in a quote in a list item', () => {
			const note = '- > - item\n  >\n  >   ~~~python\n  >   print(1)\n  >   ~~~';
			expect(languages(note)).toEqual(['python']);
		});

		it('ends a list at outdented text after a quoted heading', () => {
			expect(languages('- > # Heading\ntext\n    ```python\n    x\n    ```')).toEqual([]);
		});

		it('finds a fence behind two quote markers written without a space', () => {
			const [fence] = findFences('> > ```python\n>> print(1)\n>> ```');
			expect(fence?.body).toBe('print(1)');
		});

		it('treats a quote marker indented four columns inside a list as code', () => {
			expect(languages('-     > ~~~python\n      x\n      > ~~~')).toEqual([]);
		});

		it('does not let a numbered marker after a paragraph open a fence', () => {
			expect(languages('paragraph\n2. ```python\n   print(1)\n   ```')).toEqual([]);
		});

		it('finds a fence after a quote inside a wide list item', () => {
			const note = '-   item\n    > quoted\n\n    ~~~python\n    x\n    ~~~';
			expect(findFences(note).map((fence) => fence.body)).toEqual(['x']);
		});

		it('finds a fence indented with a tab inside a list item', () => {
			const [fence] = findFences('-\titem\n\t```python\n\tx\n\t```');
			expect(fence?.language).toBe('python');
		});

		it('returns nothing for an unclosed fence in a list item', () => {
			expect(languages('- item\n  ```python\n  x')).toEqual([]);
		});

		it('closes a tilde fence with a longer tilde fence', () => {
			expect(findFences('~~~python\nx\n~~~~')[0]?.closeLine).toBe(2);
		});

		it('does not find a fence indented four spaces', () => {
			expect(languages('    ```python\n    x\n    ```')).toEqual([]);
		});

		it('finds fences in a note with Windows line breaks', () => {
			const note = '> ```python\r\n> x\r\n> ```\r\n\r\n~~~go\r\ny\r\n~~~\r\n';
			expect(
				findFences(note).map((fence) => [fence.language, fence.body, fence.openLine]),
			).toEqual([
				['python', 'x', 0],
				['go', 'y', 4],
			]);
		});

		it('counts a lone carriage return as a line break', () => {
			expect(findFences('a\r```python\rx\r```')[0]?.openLine).toBe(1);
		});

		it('returns nothing for an unclosed fence at the end of a note without a final line break', () => {
			expect(languages('```python\nx')).toEqual([]);
		});
	});
});
