import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.TimeUnit;

/**
 * Texts waiting to be checked. Each is due 120 ms after its last change, so a check waits for typing
 * to pause. Times are `System.nanoTime` values.
 */
final class Pending {
	private static final long DELAY = TimeUnit.MILLISECONDS.toNanos(120);

	private final Map<String, Long> due = new LinkedHashMap<>();

	void changed(String uri, long now) {
		due.put(uri, now + DELAY);
	}

	boolean isEmpty() {
		return due.isEmpty();
	}

	/** How long until the first text is due. Zero or less when one is due now. Needs a waiting text. */
	long untilNext(long now) {
		return due.values().stream().mapToLong(at -> at - now).min().orElseThrow();
	}

	/** Takes the text that has been due longest, or null when none is due. */
	String takeDue(long now) {
		var first = due.entrySet().stream()
				.filter(entry -> entry.getValue() - now <= 0)
				.min((one, other) -> Long.signum(one.getValue() - other.getValue()));
		first.ifPresent(entry -> due.remove(entry.getKey()));
		return first.map(Map.Entry::getKey).orElse(null);
	}
}
