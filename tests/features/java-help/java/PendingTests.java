public class PendingTests {
	static final long MS = 1_000_000;

	public static void main(String[] args) {
		Check.that("is due 120 ms after a change, not before", () -> {
			var pending = new Pending();
			pending.changed("a", 0);

			Check.equal(null, pending.takeDue(119 * MS));
			Check.equal(1 * MS, pending.untilNext(119 * MS));
			Check.equal("a", pending.takeDue(120 * MS));
		});

		Check.that("starts the wait again at each change", () -> {
			var pending = new Pending();
			pending.changed("a", 0);
			pending.changed("a", 100 * MS);

			Check.equal(null, pending.takeDue(219 * MS));
			Check.equal("a", pending.takeDue(220 * MS));
		});

		Check.that("gives each change one check", () -> {
			var pending = new Pending();
			pending.changed("a", 0);
			pending.takeDue(120 * MS);

			Check.equal(null, pending.takeDue(500 * MS));
			Check.equal(true, pending.isEmpty());
		});

		Check.that("gives each text its own wait, the earliest first", () -> {
			var pending = new Pending();
			pending.changed("a", 0);
			pending.changed("b", 10 * MS);
			pending.changed("a", 50 * MS);

			Check.equal(80 * MS, pending.untilNext(50 * MS));
			Check.equal("b", pending.takeDue(300 * MS));
			Check.equal("a", pending.takeDue(300 * MS));
		});
	}
}
