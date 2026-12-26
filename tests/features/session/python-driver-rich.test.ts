import { afterEach, describe, expect, it } from 'vitest';
import type { FromDriverMessage } from '../../../src/features/session';
import { pythonHasModule, startPythonDriver, type PythonDriver } from '../../support/python-driver';

const started: PythonDriver[] = [];
afterEach(async () => {
	await Promise.all(started.splice(0).map((driver) => driver.stop()));
});

async function startReady(): Promise<PythonDriver> {
	const driver = startPythonDriver();
	started.push(driver);
	await driver.waitFor((message) => message.type === 'ready');
	return driver;
}

const bundlesOf = (type: 'value' | 'show', messages: readonly FromDriverMessage[]) =>
	messages.flatMap((message) => (message.type === type ? [message.bundle] : []));

const typesOf = (messages: readonly FromDriverMessage[]) => messages.map((message) => message.type);

const outOf = (messages: readonly FromDriverMessage[]) =>
	messages
		.flatMap((message) =>
			message.type === 'out' ? [[message.stream, message.text] as const] : [],
		)
		.map(([, text]) => text)
		.join('');

const hasMatplotlib = pythonHasModule('matplotlib');
const hasPandas = pythonHasModule('pandas');

describe('Python driver: rich values', () => {
	it('sends HTML next to the plain text', async () => {
		const driver = await startReady();
		const messages = await driver.run(
			"class Page:\n    def _repr_html_(self):\n        return '<b>hi</b>'\n    def __repr__(self):\n        return 'Page()'\n\nPage()",
		);
		expect(bundlesOf('value', messages)).toEqual([
			{ 'text/html': '<b>hi</b>', 'text/plain': 'Page()' },
		]);
	});

	it.each([
		['_repr_svg_', 'image/svg+xml', "'<svg></svg>'", '<svg></svg>'],
		['_repr_latex_', 'text/latex', "'$x^2$'", '$x^2$'],
		['_repr_markdown_', 'text/markdown', "'**bold**'", '**bold**'],
		['_repr_json_', 'application/json', "{'a': 1}", '{"a": 1}'],
		['_repr_png_', 'image/png', "b'\\x89PNG'", 'iVBORw=='],
		['_repr_jpeg_', 'image/jpeg', "b'\\xff\\xd8'", '/9g='],
	])('sends the result of %s as %s', async (method, mime, returned, expected) => {
		const driver = await startReady();
		const messages = await driver.run(
			`class Thing:\n    def ${method}(self):\n        return ${returned}\n    def __repr__(self):\n        return 'Thing'\n\nThing()`,
		);
		expect(bundlesOf('value', messages)).toEqual([{ [mime]: expected, 'text/plain': 'Thing' }]);
	});

	it('sends every form of a mime bundle and keeps its own plain text', async () => {
		const driver = await startReady();
		const messages = await driver.run(
			"class Mixed:\n    def _repr_mimebundle_(self, include=None, exclude=None):\n        return {'text/html': '<i>m</i>', 'text/plain': 'mixed'}\n\nMixed()",
		);
		expect(bundlesOf('value', messages)).toEqual([
			{ 'text/html': '<i>m</i>', 'text/plain': 'mixed' },
		]);
	});

	it('reads a mime bundle that comes with metadata', async () => {
		const driver = await startReady();
		const messages = await driver.run(
			"class Mixed:\n    def _repr_mimebundle_(self, include=None, exclude=None):\n        return ({'text/html': '<i>m</i>'}, {'text/html': {'a': 1}})\n    def __repr__(self):\n        return 'Mixed'\n\nMixed()",
		);
		expect(bundlesOf('value', messages)).toEqual([
			{ 'text/html': '<i>m</i>', 'text/plain': 'Mixed' },
		]);
	});

	it('prefers the mime bundle over the single forms', async () => {
		const driver = await startReady();
		const messages = await driver.run(
			"class Both:\n    def _repr_mimebundle_(self, include=None, exclude=None):\n        return {'text/html': 'from bundle'}\n    def _repr_html_(self):\n        return 'from html'\n    def _repr_latex_(self):\n        return '$y$'\n    def __repr__(self):\n        return 'Both'\n\nBoth()",
		);
		expect(bundlesOf('value', messages)).toEqual([
			{ 'text/html': 'from bundle', 'text/latex': '$y$', 'text/plain': 'Both' },
		]);
	});

	it('shows plain text when the rich method returns None', async () => {
		const driver = await startReady();
		const messages = await driver.run(
			"class Empty:\n    def _repr_html_(self):\n        return None\n    def __repr__(self):\n        return 'Empty'\n\nEmpty()",
		);
		expect(bundlesOf('value', messages)).toEqual([{ 'text/plain': 'Empty' }]);
	});

	it('shows plain text when the rich method fails, and the run still works', async () => {
		const driver = await startReady();
		const messages = await driver.run(
			"class Broken:\n    def _repr_html_(self):\n        raise ValueError('no')\n    def __repr__(self):\n        return 'Broken'\n\nBroken()",
		);
		expect(bundlesOf('value', messages)).toEqual([{ 'text/plain': 'Broken' }]);
		expect(messages.at(-1)).toMatchObject({ type: 'done', ok: true });
	});

	it('does not call a rich method on a class itself', async () => {
		const driver = await startReady();
		const messages = await driver.run(
			"class Page:\n    def _repr_html_(self):\n        return '<b>x</b>'\n\nPage",
		);
		expect(bundlesOf('value', messages)).toEqual([{ 'text/plain': "<class '__main__.Page'>" }]);
	});

	it('does not trust an object that answers every attribute', async () => {
		const driver = await startReady();
		const messages = await driver.run(
			"class Anything:\n    def __getattr__(self, name):\n        return lambda: 'wrong'\n    def __repr__(self):\n        return 'Anything'\n\nAnything()",
		);
		expect(bundlesOf('value', messages)).toEqual([{ 'text/plain': 'Anything' }]);
	});
});

describe('Python driver: display and clear_output', () => {
	const page =
		"class Page:\n    def _repr_html_(self):\n        return '<b>hi</b>'\n    def __repr__(self):\n        return 'Page()'\n";

	it('sends a shown object as a show message and no value', async () => {
		const driver = await startReady();
		const messages = await driver.run(`${page}\ndisplay(Page())`);
		expect(bundlesOf('show', messages)).toEqual([
			{ 'text/html': '<b>hi</b>', 'text/plain': 'Page()' },
		]);
		expect(bundlesOf('value', messages)).toEqual([]);
	});

	it('shows an object that has no rich form as plain text', async () => {
		const driver = await startReady();
		const messages = await driver.run("display([1, 'a'])");
		expect(bundlesOf('show', messages)).toEqual([{ 'text/plain': "[1, 'a']" }]);
	});

	it('shows each argument on its own', async () => {
		const driver = await startReady();
		const messages = await driver.run('display(1, 2)');
		expect(bundlesOf('show', messages)).toEqual([{ 'text/plain': '1' }, { 'text/plain': '2' }]);
	});

	it('keeps display between prints in order', async () => {
		const driver = await startReady();
		const messages = await driver.run("print('a')\ndisplay(5)\nprint('b')");
		expect(typesOf(messages)).toEqual(['out', 'show', 'out', 'done']);
	});

	it('sends clear from clear_output', async () => {
		const driver = await startReady();
		const messages = await driver.run("print('a')\nclear_output()\nprint('b')");
		expect(typesOf(messages)).toEqual(['out', 'clear', 'out', 'done']);
	});

	it('holds the clear of clear_output(wait=True) until there is new output', async () => {
		const driver = await startReady();
		const messages = await driver.run(
			"print('a')\nclear_output(wait=True)\nprint('b')\nclear_output(wait=True)",
		);
		expect(typesOf(messages)).toEqual(['out', 'clear', 'out', 'done']);
	});

	it('drops a pending clear at the end of a run, so the next run keeps its first output', async () => {
		const driver = await startReady();
		await driver.run("print('a')\nclear_output(wait=True)");
		const messages = await driver.run("print('b')");
		expect(typesOf(messages)).toEqual(['out', 'done']);
	});

	it('keeps the names free for the next run', async () => {
		const driver = await startReady();
		await driver.run('display = 3');
		expect(bundlesOf('value', await driver.run('display'))).toEqual([{ 'text/plain': '3' }]);
	});
});

describe('Python driver: size limits of rich output', () => {
	it('drops an item over 4 MiB, says so on the error stream and keeps the rest', async () => {
		const driver = await startReady();
		const messages = await driver.run(
			"class Huge:\n    def _repr_html_(self):\n        return 'x' * 5_000_000\n    def __repr__(self):\n        return 'Huge'\n\nHuge()",
		);
		expect(bundlesOf('value', messages)).toEqual([{ 'text/plain': 'Huge' }]);
		const note = messages.find((message) => message.type === 'out');
		expect(note).toMatchObject({ stream: 'stderr' });
		expect(outOf(messages)).toContain('text/html');
		expect(messages.at(-1)).toMatchObject({ type: 'done', ok: true });
		expect(driver.rejected).toEqual([]);
	}, 30000);

	it('keeps an item just under the limit', async () => {
		const driver = await startReady();
		const messages = await driver.run(
			"class Big:\n    def _repr_html_(self):\n        return 'x' * 4_000_000\n\nBig()",
		);
		const bundle = bundlesOf('value', messages)[0];
		expect(bundle?.['text/html']).toHaveLength(4_000_000);
		expect(driver.rejected).toEqual([]);
	}, 30000);

	it('drops the biggest item when together they are too big for one message', async () => {
		const driver = await startReady();
		const messages = await driver.run(
			"class Two:\n    def _repr_mimebundle_(self, include=None, exclude=None):\n        return {'text/html': 'a' * 3_900_000, 'text/markdown': 'b' * 3_800_000}\n    def __repr__(self):\n        return 'Two'\n\nTwo()",
		);
		const bundle = bundlesOf('value', messages)[0];
		expect(Object.keys(bundle ?? {}).sort()).toEqual(['text/markdown', 'text/plain']);
		expect(driver.rejected).toEqual([]);
	}, 30000);
});

describe('Python driver: which rich types are sent', () => {
	const bundleClass = (bundle: string) =>
		`class Thing:\n    def _repr_mimebundle_(self, include=None, exclude=None):\n        return ${bundle}\n    def __repr__(self):\n        return 'Thing()'\n\nThing()`;

	it('sends only known types and drops the others silently', async () => {
		const driver = await startReady();
		const messages = await driver.run(
			bundleClass(
				"{'text/html': '<b>x</b>', 'application/x-evil': 'boo', 'application/vnd.plotly.v1+json': '{}', 'image/svg+xml': '<svg/>'}",
			),
		);
		expect(bundlesOf('value', messages)).toEqual([
			{ 'text/html': '<b>x</b>', 'image/svg+xml': '<svg/>', 'text/plain': 'Thing()' },
		]);
		expect(outOf(messages)).toBe('');
	});

	it('keeps at most 10 types in one bundle', async () => {
		const driver = await startReady();
		const messages = await driver.run(
			'import gc\n' +
				"cap = next(o for o in gc.get_objects() if type(o).__name__ == 'FdCapture')\n" +
				'driver_globals = type(cap).fence.__globals__\n' +
				'driver_globals["MIME_ALLOWLIST"] = tuple("x/%d" % i for i in range(30))\n' +
				bundleClass('{"x/%d" % i: "v" for i in range(30)}'),
		);
		const bundle = bundlesOf('value', messages)[0] ?? {};
		expect(Object.keys(bundle)).toHaveLength(10);
		expect(bundle['text/plain']).toBe('Thing()');
	});
});

describe('Python driver: progress lines that rewrite themselves', () => {
	it('passes carriage returns through and keeps the protocol intact', async () => {
		const driver = await startReady();
		const messages = await driver.run(
			"import sys\nfor i in range(5):\n    sys.stdout.write('\\r%d%%' % (i * 25))\nprint()",
		);
		expect(outOf(messages)).toBe('\r0%\r25%\r50%\r75%\r100%\n');
		expect(messages.at(-1)).toMatchObject({ type: 'done', ok: true });
		expect(driver.rejected).toEqual([]);
	});

	it('passes carriage returns and line feeds from a child process through', async () => {
		const driver = await startReady();
		const messages = await driver.run(
			"import subprocess, sys\nsubprocess.run([sys.executable, '-c', 'import sys; sys.stdout.write(\"a\\\\rb\\\\r\\\\nc\\\\r\")'])",
		);
		expect(outOf(messages)).toBe('a\rb\r\nc\r');
		expect(driver.rejected).toEqual([]);
	});
});

describe('Python driver: matplotlib', () => {
	it('does not import matplotlib on its own', async () => {
		const driver = await startReady();
		const messages = await driver.run("import sys\n'matplotlib' in sys.modules");
		expect(bundlesOf('value', messages)).toEqual([{ 'text/plain': 'False' }]);
	});

	it('asks every program it starts for the Agg backend', async () => {
		const driver = await startReady();
		const messages = await driver.run("import os\nos.environ['MPLBACKEND']");
		expect(bundlesOf('value', messages)).toEqual([{ 'text/plain': "'Agg'" }]);
	});

	it.skipIf(!hasMatplotlib)(
		'draws without a window and without any setting',
		async () => {
			const driver = await startReady();
			const messages = await driver.run(
				'import matplotlib\nmatplotlib.get_backend().lower()',
			);
			expect(bundlesOf('value', messages)).toEqual([{ 'text/plain': "'agg'" }]);
		},
		30000,
	);

	it.skipIf(!hasMatplotlib)(
		'shows an open figure as a PNG after the block',
		async () => {
			const driver = await startReady();
			const messages = await driver.run(
				'import matplotlib.pyplot as plt\nplt.plot([1, 2, 3])',
			);
			const shown = bundlesOf('show', messages);
			expect(shown).toHaveLength(1);
			// The first bytes of every PNG file, in base64.
			expect(shown[0]?.['image/png']?.startsWith('iVBORw0KGgo')).toBe(true);
			expect(messages.at(-1)).toMatchObject({ type: 'done', ok: true });
			expect(driver.rejected).toEqual([]);
		},
		30000,
	);

	it.skipIf(!hasMatplotlib)(
		'shows each open figure, then closes them',
		async () => {
			const driver = await startReady();
			const first = await driver.run(
				'import matplotlib.pyplot as plt\nplt.figure()\nplt.plot([1])\nplt.figure()\nplt.plot([2])',
			);
			expect(bundlesOf('show', first)).toHaveLength(2);
			const second = await driver.run('1 + 1');
			expect(bundlesOf('show', second)).toEqual([]);
			const third = await driver.run('plt.plot([3])');
			expect(bundlesOf('show', third)).toHaveLength(1);
		},
		30000,
	);

	it.skipIf(!hasMatplotlib)(
		'shows the figure after the value of the block',
		async () => {
			const driver = await startReady();
			const messages = await driver.run('import matplotlib.pyplot as plt\nplt.plot([1])\n7');
			expect(typesOf(messages)).toEqual(['value', 'show', 'done']);
		},
		30000,
	);

	it.skipIf(!hasMatplotlib)(
		'shows a figure even when the block fails afterwards',
		async () => {
			const driver = await startReady();
			const messages = await driver.run(
				'import matplotlib.pyplot as plt\nplt.plot([1])\n1 / 0',
			);
			expect(typesOf(messages)).toEqual(['error', 'show', 'done']);
		},
		30000,
	);

	it.skipIf(!hasMatplotlib)(
		'does not show an empty figure',
		async () => {
			const driver = await startReady();
			const messages = await driver.run('import matplotlib.pyplot as plt\nplt.figure()');
			expect(bundlesOf('show', messages)).toEqual([]);
		},
		30000,
	);

	it.skipIf(!hasMatplotlib)(
		'keeps quiet when the code calls plt.show()',
		async () => {
			const driver = await startReady();
			const messages = await driver.run(
				'import matplotlib.pyplot as plt\nplt.plot([1])\nplt.show()',
			);
			expect(outOf(messages)).toBe('');
			expect(bundlesOf('show', messages)).toHaveLength(1);
		},
		30000,
	);
});

describe('Python driver: pandas', () => {
	it.skipIf(!hasPandas)(
		'shows a data frame as an HTML table',
		async () => {
			const driver = await startReady();
			const messages = await driver.run("import pandas as pd\npd.DataFrame({'a': [1, 2]})");
			const bundle = bundlesOf('value', messages)[0];
			expect(bundle?.['text/html']).toContain('<table');
			expect(bundle?.['text/plain']).toContain('a');
			expect(driver.rejected).toEqual([]);
		},
		30000,
	);

	it.skipIf(!hasPandas)(
		'shows a data frame given to display as a show message',
		async () => {
			const driver = await startReady();
			const messages = await driver.run(
				"import pandas as pd\ndisplay(pd.DataFrame({'a': [1, 2]}))",
			);
			expect(bundlesOf('show', messages)[0]?.['text/html']).toContain('<table');
		},
		30000,
	);
});

describe('Python driver: %time and %timeit', () => {
	const perLoop = /^\d+ loops, best of 5: \d+(\.\d+)? (ns|µs|ms|s) per loop\n$/u;

	it('times a statement with an automatic loop count', async () => {
		const driver = await startReady();
		const messages = await driver.run('%timeit sum(range(10))');
		expect(outOf(messages)).toMatch(perLoop);
		expect(bundlesOf('value', messages)).toEqual([]);
		expect(messages.at(-1)).toMatchObject({ type: 'done', ok: true });
	}, 30000);

	it('uses names from earlier blocks', async () => {
		const driver = await startReady();
		await driver.run('data = list(range(100))');
		const messages = await driver.run('%timeit len(data)');
		expect(outOf(messages)).toMatch(perLoop);
	}, 30000);

	it('prints the wall time of %time', async () => {
		const driver = await startReady();
		const messages = await driver.run('%time sum(range(1000))');
		expect(outOf(messages)).toMatch(/^Wall time: \d+(\.\d+)? (ns|µs|ms|s)\n$/u);
	});

	it('shows the value that %time computed', async () => {
		const driver = await startReady();
		const messages = await driver.run('%time 6 * 7');
		expect(bundlesOf('value', messages)).toEqual([{ 'text/plain': '42' }]);
	});

	it('keeps the names that %time assigns', async () => {
		const driver = await startReady();
		await driver.run('%time answer = 6 * 7');
		expect(bundlesOf('value', await driver.run('answer'))).toEqual([{ 'text/plain': '42' }]);
	});

	it('runs the other lines of the block after the timed line', async () => {
		const driver = await startReady();
		const messages = await driver.run("%time pass\nprint('after')\n1 + 1");
		expect(outOf(messages)).toMatch(/^Wall time: .*\nafter\n$/u);
		expect(bundlesOf('value', messages)).toEqual([{ 'text/plain': '2' }]);
	});

	it('skips blank lines before the magic', async () => {
		const driver = await startReady();
		const messages = await driver.run('\n\n%time pass');
		expect(outOf(messages)).toMatch(/^Wall time: /u);
	});

	it('reports an error in the timed statement on its line', async () => {
		const driver = await startReady();
		const messages = await driver.run('\n%timeit 1 / 0');
		expect(messages.find((message) => message.type === 'error')).toMatchObject({
			kind: 'ZeroDivisionError',
			line: 2,
		});
		expect(messages.at(-1)).toMatchObject({ type: 'done', ok: false });
	});

	it('runs nothing when the timed statement does not compile', async () => {
		const driver = await startReady();
		const messages = await driver.run('print("never")\n%time 1 +');
		expect(outOf(messages)).toBe('');
		expect(messages.find((message) => message.type === 'error')).toMatchObject({
			kind: 'SyntaxError',
		});
	});

	it.each([
		['not on the first line', 'x = 1\n%timeit x'],
		['after a comment', '# note\n%time 1'],
		['indented', ' %time 1'],
		['without a statement', '%timeit'],
		['with an option', '%timeit -n 5 1'],
		['for a cell', '%%timeit\n1'],
		['a magic we do not have', '%matplotlib inline'],
	])('leaves %s to Python, which rejects it', async (_name, code) => {
		const driver = await startReady();
		const messages = await driver.run(code);
		expect(messages.find((message) => message.type === 'error')).toBeDefined();
		expect(outOf(messages)).toBe('');
	});

	it('does not read a percent sign inside a string as a magic', async () => {
		const driver = await startReady();
		const messages = await driver.run("text = '''\n%time 1\n'''\ntext");
		expect(bundlesOf('value', messages)).toEqual([{ 'text/plain': "'\\n%time 1\\n'" }]);
	});

	it('does not run anything but Python', async () => {
		const driver = await startReady();
		const messages = await driver.run('%time !echo hacked');
		expect(messages.find((message) => message.type === 'error')).toMatchObject({
			kind: 'SyntaxError',
		});
		expect(outOf(messages)).not.toContain('hacked');
	});
});
