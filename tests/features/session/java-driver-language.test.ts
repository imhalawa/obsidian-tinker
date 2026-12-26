import { describe, expect, it } from 'vitest';
import {
	errorsOf,
	outOf,
	plainValuesOf,
	useSharedJavaDriver,
	type JavaDriver,
} from '../../support/java-driver';

/** Runs a block in the shared driver and returns its value and what it printed. */
async function run(driver: JavaDriver, code: string) {
	const messages = await driver.run(code);
	return { value: plainValuesOf(messages), out: outOf(messages), errors: errorsOf(messages) };
}

describe('Java driver: language features of Java 11 to 21', () => {
	const shared = useSharedJavaDriver();

	it('runs generic classes and methods', async () => {
		const result = await run(
			shared(),
			[
				'class Box<T extends Comparable<T>> {',
				'    private final T value;',
				'    Box(T value) { this.value = value; }',
				'    boolean bigger(Box<T> other) { return value.compareTo(other.value) > 0; }',
				'}',
				'static <T> List<T> twice(T item) { return List.of(item, item); }',
				'new Box<>(5).bigger(new Box<>(3)) + " " + twice("a")',
			].join('\n'),
		);
		expect(result.errors).toEqual([]);
		expect(result.value).toEqual(['"true [a, a]"']);
	});

	it('runs interfaces with default methods and enums with fields', async () => {
		const result = await run(
			shared(),
			[
				'interface Greeter { String name(); default String greet() { return "Hi " + name(); } }',
				'enum Planet implements Greeter {',
				'    EARTH(1.0), MARS(0.38);',
				'    final double gravity;',
				'    Planet(double gravity) { this.gravity = gravity; }',
				'}',
				'Planet.MARS.greet() + " " + Planet.MARS.gravity + " " + Arrays.toString(Planet.values())',
			].join('\n'),
		);
		expect(result.errors).toEqual([]);
		expect(result.value).toEqual(['"Hi MARS 0.38 [EARTH, MARS]"']);
	});

	it('runs records with a compact constructor and a method', async () => {
		const result = await run(
			shared(),
			[
				'record Range(int low, int high) {',
				'    public Range {',
				'        if (low > high) throw new IllegalArgumentException("low is above high");',
				'    }',
				'    int size() { return high - low; }',
				'}',
				'new Range(2, 9).size()',
			].join('\n'),
		);
		expect(result.errors).toEqual([]);
		expect(result.value).toEqual(['7']);
		const bad = await run(shared(), 'new Range(5, 1)');
		expect(bad.errors).toEqual([expect.objectContaining({ kind: 'IllegalArgumentException' })]);
	});

	it('tells a learner to write public when a compact constructor or a method needs it', async () => {
		const compact = await run(shared(), 'record Pair(int a) {\n    Pair {\n    }\n}');
		expect(compact.errors).toEqual([
			expect.objectContaining({ kind: 'CompileError', line: 2 }),
		]);
		expect(compact.errors[0]?.text).toContain('Hint: the types of a block are public here');
		const method = await run(
			shared(),
			'class Door implements AutoCloseable {\n    void close() {}\n}',
		);
		expect(method.errors[0]?.text).toContain('write public before it');
	});

	it('runs a sealed interface with a pattern matching switch', async () => {
		const result = await run(
			shared(),
			[
				'sealed interface Shape permits Circle, Square {}',
				'record Circle(double r) implements Shape {}',
				'record Square(double side) implements Shape {}',
				'double area(Shape shape) {',
				'    return switch (shape) {',
				'        case Circle c -> Math.PI * c.r() * c.r();',
				'        case Square s -> s.side() * s.side();',
				'    };',
				'}',
				'area(new Square(3)) + " " + Math.round(area(new Circle(1)) * 100) / 100.0',
			].join('\n'),
		);
		expect(result.errors).toEqual([]);
		expect(result.value).toEqual(['"9.0 3.14"']);
	});

	it('runs record patterns and guards in a switch', async () => {
		const result = await run(
			shared(),
			[
				'record Point(int x, int y) {}',
				'String where(Object o) {',
				'    return switch (o) {',
				'        case Point(int x, int y) when x == y -> "diagonal";',
				'        case Point(int x, int y) -> "point " + x + "," + y;',
				'        case String s -> "text " + s;',
				'        default -> "other";',
				'    };',
				'}',
				'List.of(where(new Point(1, 1)), where(new Point(1, 2)), where("a"), where(3))',
			].join('\n'),
		);
		expect(result.errors).toEqual([]);
		expect(result.value).toEqual(['[diagonal, point 1,2, text a, other]']);
	});

	it('runs instanceof patterns, var and enhanced switch', async () => {
		const result = await run(
			shared(),
			[
				'var items = new ArrayList<Object>(List.of(1, "two", 3.0));',
				'var parts = new ArrayList<String>();',
				'for (var item : items) {',
				'    if (item instanceof String s && s.length() == 3) parts.add("S" + s);',
				'    else if (item instanceof Integer i) parts.add("I" + i);',
				'    else parts.add("?");',
				'}',
				'var day = 3;',
				'var name = switch (day) { case 1, 7 -> "weekend"; case 3 -> "midweek"; default -> "other"; };',
				'parts + " " + name',
			].join('\n'),
		);
		expect(result.errors).toEqual([]);
		expect(result.value).toEqual(['"[I1, Stwo, ?] midweek"']);
	});

	it('runs text blocks', async () => {
		const result = await run(
			shared(),
			'String poem = """\n    Roses are red,\n      violets are "blue"\n    """;\nSystem.out.print(poem);\npoem.lines().count()',
		);
		expect(result.errors).toEqual([]);
		expect(result.out).toBe('Roses are red,\n  violets are "blue"\n');
		expect(result.value).toEqual(['2']);
	});

	it('runs lambdas, method references and functional interfaces', async () => {
		const result = await run(
			shared(),
			[
				'Function<Integer, Integer> square = n -> n * n;',
				'BiFunction<Integer, Integer, Integer> add = Integer::sum;',
				'Supplier<String> hello = () -> "hello";',
				'UnaryOperator<String> shout = String::toUpperCase;',
				'square.andThen(n -> n + 1).apply(4) + " " + add.apply(2, 3) + " " + shout.apply(hello.get())',
			].join('\n'),
		);
		expect(result.errors).toEqual([]);
		expect(result.value).toEqual(['"17 5 HELLO"']);
	});

	it('runs streams and collectors', async () => {
		const result = await run(
			shared(),
			[
				'record Person(String name, int age) {}',
				'var people = List.of(new Person("Ada", 36), new Person("Alan", 41), new Person("Grace", 36));',
				'people.stream().collect(Collectors.groupingBy(Person::age, TreeMap::new,',
				'    Collectors.mapping(Person::name, Collectors.toList())))',
			].join('\n'),
		);
		expect(result.errors).toEqual([]);
		expect(result.value).toEqual(['{36=[Ada, Grace], 41=[Alan]}']);
		const numbers = await run(
			shared(),
			'IntStream.rangeClosed(1, 5).boxed().map(n -> n * n).filter(n -> n % 2 == 1).collect(Collectors.toList())',
		);
		expect(numbers.value).toEqual(['[1, 9, 25]']);
		const sum = await run(shared(), 'IntStream.range(0, 1_000_000).asLongStream().sum()');
		expect(sum.value).toEqual(['499999500000']);
	});

	it('runs Optional, StringBuilder, String.format and java.time', async () => {
		const result = await run(
			shared(),
			[
				'var sb = new StringBuilder();',
				"for (int i = 0; i < 3; i++) sb.append(i).append(',');",
				'sb.setLength(sb.length() - 1);',
				'String.format("%s|%5.2f|%03d|%s", sb, Math.E, 7, Optional.of("x").map(String::toUpperCase).orElse("none"))',
				'  + " " + java.time.LocalDate.of(2024, 2, 29).plusYears(1)',
			].join('\n'),
		);
		expect(result.errors).toEqual([]);
		expect(result.value).toEqual(['"0,1,2| 2.72|007|X 2025-02-28"']);
	});

	it('runs try with resources, custom exceptions and finally', async () => {
		const result = await run(
			shared(),
			[
				'class Door implements AutoCloseable {',
				'    final String name;',
				'    Door(String name) { this.name = name; System.out.println("open " + name); }',
				'    public void close() { System.out.println("close " + name); }',
				'}',
				'class TooLate extends Exception { TooLate(String m) { super(m); } }',
				'try (var a = new Door("a"); var b = new Door("b")) {',
				'    throw new TooLate("late");',
				'} catch (TooLate e) {',
				'    System.out.println("caught " + e.getMessage());',
				'} finally {',
				'    System.out.println("finally");',
				'}',
			].join('\n'),
		);
		expect(result.errors).toEqual([]);
		expect(result.out).toBe('open a\nopen b\nclose b\nclose a\ncaught late\nfinally\n');
	});

	it('prints collections, maps, arrays and records the way Java does', async () => {
		const driver = shared();
		const checks: [string, string][] = [
			['List.of(1, 2, 3)', '[1, 2, 3]'],
			['new ArrayList<>(List.of("a", "b"))', '[a, b]'],
			['Map.of("k", 1)', '{k=1}'],
			['new TreeMap<>(Map.of("b", 2, "a", 1))', '{a=1, b=2}'],
			['new int[] { 1, 2, 3 }', '[1, 2, 3]'],
			['new String[][] { { "a" }, { "b", "c" } }', '[[a], [b, c]]'],
			['new HashSet<>(List.of(5))', '[5]'],
			['Optional.of(3)', 'Optional[3]'],
			['new StringBuilder("sb")', 'sb'],
			["'c'", "'c'"],
			['"text"', '"text"'],
			['2.50', '2.5'],
			['10L', '10'],
			['null', 'null'],
		];
		const shown: [string, string][] = [];
		for (const [code] of checks) {
			shown.push([code, (await run(driver, code)).value.join('')]);
		}
		expect(shown).toEqual(checks);
	});
});
