import { describe, expect, it } from 'vitest';
import { OutputLog } from '../../../src/features/output-log';

describe('OutputLog colors', () => {
	const esc = String.fromCharCode(27);
	const texts = (log: OutputLog) => log.lines().map((line) => line.text);

	it('gives a kept line the colors of lines that were dropped', () => {
		const log = new OutputLog(2);
		log.write('stdout', `${esc}[31mred\none\ntwo\n`);
		expect(texts(log)).toEqual([`${esc}[31mone`, `${esc}[31mtwo`]);
	});

	it('does not add a code to a line that starts plain', () => {
		const log = new OutputLog(1);
		log.write('stdout', `${esc}[31mred${esc}[0m\nplain\n`);
		expect(texts(log)).toEqual(['plain']);
	});

	it('follows colors set in a part of a long line that was cut', () => {
		const log = new OutputLog(5, 10);
		log.write('stdout', `${'a'.repeat(30)}${esc}[32m\nnext\n`);
		expect(texts(log)[1]).toBe(`${esc}[32mnext`);
	});

	it('keeps the color of a line that was dropped before its end', () => {
		const log = new OutputLog(1);
		log.write('stdout', `${esc}[31mpartial`);
		log.write('stderr', 'error\n');
		log.write('stdout', '\nnext\n');
		expect(texts(log)).toEqual([`${esc}[31mnext`]);
	});

	it('gives a line that is still open the colors it began with', () => {
		const log = new OutputLog(5);
		log.write('stdout', `${esc}[34mone\ntwo`);
		expect(texts(log)).toEqual([`${esc}[34mone`, `${esc}[34mtwo`]);
	});
});

describe('OutputLog colors in odd input', () => {
	const esc = String.fromCharCode(27);
	const texts = (log: OutputLog) => log.lines().map((line) => line.text);

	it('follows a color code that arrives in two chunks', () => {
		const log = new OutputLog(1);
		log.write('stdout', `${esc}[3`);
		log.write('stdout', '1mred\nnext\n');
		expect(texts(log)).toEqual([`${esc}[31mnext`]);
	});

	it('does not show a half-written color code as text', () => {
		const log = new OutputLog(5);
		log.write('stdout', `a${esc}[3`);
		expect(texts(log)).toEqual(['a']);
	});

	it('keeps a color code with colons in front of the text, outside the limit', () => {
		const log = new OutputLog(5, 5);
		log.write('stdout', `${esc}[38:2::255:0:0mhello\n`);
		expect(texts(log)).toEqual([`${esc}[38:2::255:0:0mhello`]);
	});

	it('never leaves half a color code in front of the clipping mark', () => {
		const log = new OutputLog(5, 5);
		log.write('stdout', `abc${esc}[31mred\n`);
		expect(texts(log)).toEqual([`abc…`]);
	});

	it('tells which color code a stream has not finished yet', () => {
		const log = new OutputLog(5);
		log.write('stdout', `a${esc}[3`);
		expect(log.unfinishedEscapeOf('stdout')).toBe(`${esc}[3`);
		expect(log.unfinishedEscapeOf('stderr')).toBe('');
	});

	it('closes a long colored line that was cut, so a later plain line stays plain', () => {
		const log = new OutputLog(5, 10);
		log.write('stdout', `${esc}[1m${'a'.repeat(30)}${esc}[0m\nplain\n`);
		const [first, second] = texts(log);
		expect(first?.endsWith(`${esc}[0m`)).toBe(true);
		expect(second).toBe('plain');
	});
});

describe('OutputLog colors kept with a line', () => {
	const esc = String.fromCharCode(27);

	it('does not count the saved color prefix against the line limit', () => {
		const log = new OutputLog(5, 10);
		log.write('stdout', `${esc}[31m${'a'.repeat(10)}\n`);
		expect(log.lines()[0]?.text).toBe(`${esc}[31m${'a'.repeat(10)}`);
	});

	it('closes a cut line that only inherited its color', () => {
		const log = new OutputLog(5, 5);
		log.write('stdout', `${esc}[31mx\n`);
		log.write('stdout', `aaaaaa${esc}[0m\nplain\n`);
		const texts = log.lines().map((line) => line.text);
		expect(texts[1]?.endsWith(`${esc}[0m`)).toBe(true);
		expect(texts[2]).toBe('plain');
	});

	it('keeps a very long run of color codes within a small bound', () => {
		const log = new OutputLog(5, 10);
		log.write('stdout', `${`${esc}[31m`.repeat(20_000)}abc\n`);
		expect(log.lines()[0]?.text.length).toBeLessThan(200);
		expect(log.lines()[0]?.text.endsWith('abc')).toBe(true);
	});

	it('tells the colors the stream ends in, also after a cut line', () => {
		const log = new OutputLog(5, 10);
		log.write('stdout', `${esc}[31m${'a'.repeat(30)}\n`);
		expect(log.endingStyleCodes('stdout')).toBe(`${esc}[31m`);
		expect(log.endingStyleCodes('stderr')).toBe('');
	});
});

describe('OutputLog', () => {
	it('starts empty', () => {
		const log = new OutputLog(10);
		expect(log.lines()).toEqual([]);
		expect(log.droppedLines).toBe(0);
	});

	it('keeps whole lines from one chunk', () => {
		const log = new OutputLog(10);
		log.write('stdout', 'a\nb\n');
		expect(log.lines()).toEqual([
			{ stream: 'stdout', text: 'a' },
			{ stream: 'stdout', text: 'b' },
		]);
	});

	it('joins a line that arrives in pieces', () => {
		const log = new OutputLog(10);
		log.write('stdout', 'hel');
		log.write('stdout', 'lo wor');
		log.write('stdout', 'ld\n');
		expect(log.lines()).toEqual([{ stream: 'stdout', text: 'hello world' }]);
	});

	it('shows the unfinished last line, as a prompt without a newline', () => {
		const log = new OutputLog(10);
		log.write('stdout', 'name? ');
		expect(log.lines()).toEqual([{ stream: 'stdout', text: 'name? ' }]);
		expect(log.endsWithPartialLine()).toBe(true);
	});

	it('does not report a partial line after a newline', () => {
		const log = new OutputLog(10);
		log.write('stdout', 'done\n');
		expect(log.endsWithPartialLine()).toBe(false);
	});

	it('treats a windows line ending as one break', () => {
		const log = new OutputLog(10);
		log.write('stdout', 'a\r\nb\r');
		log.write('stdout', '\n');
		expect(log.lines().map((line) => line.text)).toEqual(['a', 'b']);
	});

	it('keeps lines of each stream apart so pieces do not mix', () => {
		const log = new OutputLog(10);
		log.write('stdout', 'out-1 ');
		log.write('stderr', 'err-1\n');
		log.write('stdout', 'out-2\n');
		expect(log.lines()).toEqual([
			{ stream: 'stderr', text: 'err-1' },
			{ stream: 'stdout', text: 'out-1 out-2' },
		]);
	});

	it('keeps an empty line', () => {
		const log = new OutputLog(10);
		log.write('stdout', 'a\n\nb\n');
		expect(log.lines().map((line) => line.text)).toEqual(['a', '', 'b']);
	});

	it('drops the oldest lines past the limit and counts them', () => {
		const log = new OutputLog(3);
		log.write('stdout', '1\n2\n3\n4\n5\n');
		expect(log.lines().map((line) => line.text)).toEqual(['3', '4', '5']);
		expect(log.droppedLines).toBe(2);
	});

	it('survives a million lines within the limit', () => {
		const log = new OutputLog(5000);
		const chunk = 'x\n'.repeat(100000);
		for (let index = 0; index < 10; index++) log.write('stdout', chunk);
		expect(log.lines()).toHaveLength(5000);
		expect(log.droppedLines).toBe(1000000 - 5000);
	});

	it('records typed input as its own kind of line', () => {
		const log = new OutputLog(10);
		log.write('stdout', 'name? ');
		log.writeInput('Mo');
		log.write('stdout', 'hi Mo\n');
		expect(log.lines()).toEqual([
			{ stream: 'stdout', text: 'name? ' },
			{ stream: 'input', text: 'Mo' },
			{ stream: 'stdout', text: 'hi Mo' },
		]);
	});

	it('gives the text of the last bytes for saving, cut at a line start', () => {
		const log = new OutputLog(100);
		log.write('stdout', 'aaaa\nbbbb\ncccc\n');
		expect(log.tailText(10)).toBe('bbbb\ncccc');
	});

	it('gives all text when it fits the byte limit', () => {
		const log = new OutputLog(100);
		log.write('stdout', 'a\nb\n');
		expect(log.tailText(1000)).toBe('a\nb');
	});

	it('cuts a line that grows past the length limit, without a newline', () => {
		const log = new OutputLog(10, 5);
		log.write('stdout', 'abc');
		log.write('stdout', 'defgh');
		expect(log.lines()).toEqual([{ stream: 'stdout', text: 'abcde…' }]);
	});

	it('cuts a long finished line', () => {
		const log = new OutputLog(10, 3);
		log.write('stdout', 'abcdef\n');
		expect(log.lines()).toEqual([{ stream: 'stdout', text: 'abc…' }]);
	});

	it('keeps the end of a last line that alone is larger than the byte limit', () => {
		const log = new OutputLog(10);
		log.write('stdout', 'abcdefghij\n');
		expect(log.tailText(4)).toBe('ghij');
	});

	it('joins a windows line ending split across chunks', () => {
		const log = new OutputLog(10);
		log.write('stdout', 'a\r');
		expect(log.lines()).toEqual([{ stream: 'stdout', text: 'a' }]);
		log.write('stdout', '\nb\n');
		expect(log.lines()).toEqual([
			{ stream: 'stdout', text: 'a' },
			{ stream: 'stdout', text: 'b' },
		]);
	});

	it('writes typed input after flushing an unfinished line', () => {
		const log = new OutputLog(10);
		log.write('stderr', 'name? ');
		log.writeInput('Ada');
		expect(log.lines()).toEqual([
			{ stream: 'stderr', text: 'name? ' },
			{ stream: 'input', text: 'Ada' },
		]);
	});
	it('cuts a long line on a code point, not inside a surrogate pair', () => {
		const log = new OutputLog(10, 3);
		log.write('stdout', '😀😀\n');
		expect(log.lines()).toEqual([{ stream: 'stdout', text: '😀…' }]);
	});

	it('cuts the tail text on a code point', () => {
		const log = new OutputLog(10);
		log.write('stdout', '😀\n');
		expect(log.tailText(3)).toBe('');
		expect(log.tailText(4)).toBe('😀');
	});

	it('remembers that a pending line was cut, across chunks', () => {
		const log = new OutputLog(10, 3);
		log.write('stdout', '😀😀');
		log.write('stdout', 'x');
		log.write('stdout', 'y');
		expect(log.lines()).toEqual([{ stream: 'stdout', text: '😀…' }]);
		log.write('stdout', '\nz\n');
		expect(log.lines().map((line) => line.text)).toEqual(['😀…', 'z']);
	});

	it('keeps a pending carriage return apart from the capped text', () => {
		const log = new OutputLog(10, 5);
		log.write('stdout', 'abcde\r');
		log.write('stdout', '\n');
		expect(log.lines()).toEqual([{ stream: 'stdout', text: 'abcde' }]);
	});

	it('clips typed input', () => {
		const log = new OutputLog(10, 5);
		log.writeInput('abcdefgh');
		expect(log.lines()).toEqual([{ stream: 'input', text: 'abcde…' }]);
	});

	it('counts pending lines when it drops old lines', () => {
		const log = new OutputLog(2);
		log.write('stdout', 'a\nb\n');
		log.write('stdout', 'prompt? ');
		expect(log.lines().map((line) => line.text)).toEqual(['b', 'prompt? ']);
		expect(log.droppedLines).toBe(1);
	});

	it('never shows more lines than the limit, even from two streams', () => {
		const log = new OutputLog(1);
		log.write('stdout', 'a');
		log.write('stderr', 'b');
		expect(log.lines()).toHaveLength(1);
		expect(log.droppedLines).toBe(1);
	});

	it('keeps only the newest lines of one very large chunk', () => {
		const log = new OutputLog(5);
		log.write('stdout', 'x\n'.repeat(50_000));
		expect(log.lines()).toHaveLength(5);
		expect(log.droppedLines).toBe(49_995);
	});

	it('counts lines dropped from a large chunk that ends mid-line', () => {
		const log = new OutputLog(5);
		log.write('stdout', `${'x\n'.repeat(10_000)}tail`);
		expect(log.lines().map((line) => line.text)).toEqual(['x', 'x', 'x', 'x', 'tail']);
		expect(log.droppedLines).toBe(9_996);
	});

	it('keeps a held carriage return when the next chunk does not start a new line', () => {
		const log = new OutputLog(10);
		log.write('stdout', '10%\r');
		log.write('stdout', '20%');
		expect(log.lines()).toEqual([{ stream: 'stdout', text: '10%\r20%' }]);
	});

	it('keeps a held carriage return when the line is already full', () => {
		const log = new OutputLog(10, 3);
		log.write('stdout', 'abc\r');
		log.write('stdout', 'd');
		expect(log.lines()).toEqual([{ stream: 'stdout', text: 'abc…' }]);
	});

	it('cuts the line when a held carriage return does not fit', () => {
		const log = new OutputLog(10, 3);
		log.write('stdout', 'ab\r');
		log.write('stdout', 'cd');
		expect(log.lines()).toEqual([{ stream: 'stdout', text: 'ab\r…' }]);
	});

	it('is not mid-line when only a carriage return is held', () => {
		const log = new OutputLog(10);
		log.write('stdout', 'done\n');
		log.write('stdout', '\r');
		expect(log.endsWithPartialLine()).toBe(false);
	});

	it('drops a held carriage return when input is written', () => {
		const log = new OutputLog(10);
		log.write('stdout', 'done\n');
		log.write('stdout', '\r');
		log.writeInput('hi');
		log.write('stdout', 'next\n');
		expect(log.lines().map((line) => line.text)).toEqual(['done', 'hi', 'next']);
	});

	it('drops the older pending line first when stderr came before stdout', () => {
		const log = new OutputLog(1);
		log.write('stderr', 'old');
		log.write('stdout', 'new');
		expect(log.lines()).toEqual([{ stream: 'stdout', text: 'new' }]);
		expect(log.droppedLines).toBe(1);
	});

	it('drops the older pending line first when stdout came before stderr', () => {
		const log = new OutputLog(1);
		log.write('stdout', 'old');
		log.write('stderr', 'new');
		expect(log.lines()).toEqual([{ stream: 'stderr', text: 'new' }]);
		expect(log.droppedLines).toBe(1);
	});

	it('keeps an evicted pending line dropped until its newline and counts it once', () => {
		const log = new OutputLog(1);
		log.write('stdout', 'old');
		log.write('stderr', 'new');
		log.write('stderr', '\n');
		log.write('stdout', '\n');
		expect(log.lines()).toEqual([{ stream: 'stderr', text: 'new' }]);
		expect(log.droppedLines).toBe(1);
	});

	it('numbers a new pending line before a large chunk evicts', () => {
		const log = new OutputLog(1);
		log.write('stderr', 'old');
		log.write('stdout', 'x\n'.repeat(2001) + 'tail');
		expect(log.lines()).toEqual([{ stream: 'stdout', text: 'tail' }]);
	});

	it('keeps the new tail of a huge chunk over an older pending line', () => {
		const log = new OutputLog(1);
		log.write('stderr', 'old');
		log.write('stdout', 'x\n'.repeat(2002) + 'new');
		expect(log.lines()).toEqual([{ stream: 'stdout', text: 'new' }]);
	});

	it('keeps a newer finished line over an older pending line', () => {
		const log = new OutputLog(1);
		log.write('stderr', 'old');
		log.write('stdout', 'new\n');
		expect(log.lines()).toEqual([{ stream: 'stdout', text: 'new' }]);
		log.write('stdout', 'newer\n');
		expect(log.lines()).toEqual([{ stream: 'stdout', text: 'newer' }]);
		expect(log.droppedLines).toBe(2);
	});

	it('keeps a newer pending line over an older finished line', () => {
		const log = new OutputLog(1);
		log.write('stdout', 'old\n');
		log.write('stderr', 'new');
		expect(log.lines()).toEqual([{ stream: 'stderr', text: 'new' }]);
		expect(log.droppedLines).toBe(1);
	});

	it('keeps the age of a pending line when its newline arrives', () => {
		const log = new OutputLog(2);
		log.write('stderr', 'old');
		log.write('stdout', 'new\n');
		log.write('stderr', '\nextra\n');
		expect(log.lines()).toEqual([
			{ stream: 'stdout', text: 'new' },
			{ stream: 'stderr', text: 'extra' },
		]);
		expect(log.droppedLines).toBe(1);
	});

	it('keeps the age of a pending line when it is flushed', () => {
		const log = new OutputLog(2);
		log.write('stderr', 'old');
		log.write('stdout', 'new\n');
		log.writeInput('typed');
		expect(log.lines()).toEqual([
			{ stream: 'stdout', text: 'new' },
			{ stream: 'input', text: 'typed' },
		]);
		expect(log.droppedLines).toBe(1);
	});

	describe('an unfinished line on one stream and finished lines on the other', () => {
		it('evicts the older pending stdout line for a finished stderr line', () => {
			const log = new OutputLog(1);
			log.write('stdout', 'old');
			log.write('stderr', 'new\n');
			expect(log.lines()).toEqual([{ stream: 'stderr', text: 'new' }]);
			expect(log.droppedLines).toBe(1);
		});

		it('keeps only the newest finished stderr lines while stdout stays unfinished', () => {
			const log = new OutputLog(1);
			log.write('stdout', 'old');
			log.write('stderr', 'a\n');
			log.write('stderr', 'b\n');
			log.write('stderr', 'c\n');
			expect(log.lines()).toEqual([{ stream: 'stderr', text: 'c' }]);
			expect(log.droppedLines).toBe(3);
		});

		it('keeps the newest two with a limit of 2', () => {
			const log = new OutputLog(2);
			log.write('stdout', 'old');
			log.write('stderr', 'a\n');
			expect(log.lines()).toEqual([
				{ stream: 'stderr', text: 'a' },
				{ stream: 'stdout', text: 'old' },
			]);
			log.write('stderr', 'b\n');
			log.write('stderr', 'c\n');
			expect(log.lines()).toEqual([
				{ stream: 'stderr', text: 'b' },
				{ stream: 'stderr', text: 'c' },
			]);
			expect(log.droppedLines).toBe(2);
		});

		it('keeps an evicted pending line suppressed until its newline', () => {
			const log = new OutputLog(1);
			log.write('stdout', 'old');
			log.write('stderr', 'new\n');
			log.write('stdout', ' more');
			expect(log.lines()).toEqual([{ stream: 'stderr', text: 'new' }]);
			log.write('stdout', ' end\n');
			expect(log.lines()).toEqual([{ stream: 'stderr', text: 'new' }]);
			log.write('stdout', 'fresh');
			expect(log.lines()).toEqual([{ stream: 'stdout', text: 'fresh' }]);
		});

		it('evicts the older pending stderr line for a finished stdout line', () => {
			const log = new OutputLog(1);
			log.write('stderr', 'old');
			log.write('stdout', 'new\n');
			log.write('stdout', 'newer\n');
			expect(log.lines()).toEqual([{ stream: 'stdout', text: 'newer' }]);
			expect(log.droppedLines).toBe(2);
		});
	});
});
