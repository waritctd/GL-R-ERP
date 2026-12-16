package th.co.glr.hr.timing;

import java.time.OffsetDateTime;
import java.util.Comparator;

/** The running total of one hr.request_timing row. Only one thread touches it at a time. */
final class RequestTimingTotals {

    /** Upper edge of each band in milliseconds. The last band, over_10000, has none. */
    private static final int[] BAND_LIMITS_MS = {100, 250, 500, 1000, 2000, 5000, 10000};

    /** Sorted by this key, so two writers would always lock rows in the same order. */
    record Key(OffsetDateTime hourAt, String method, String route) implements Comparable<Key> {
        private static final Comparator<Key> ORDER =
            Comparator.comparing(Key::hourAt).thenComparing(Key::method).thenComparing(Key::route);

        @Override
        public int compareTo(Key other) {
            return ORDER.compare(this, other);
        }
    }

    int calls;
    int errors;
    long totalMs;
    int maxMs;
    final int[] bands = new int[BAND_LIMITS_MS.length + 1];

    void add(RequestTiming timing) {
        calls++;
        if (timing.error()) {
            errors++;
        }
        totalMs += timing.durationMs();
        maxMs = Math.max(maxMs, timing.durationMs());
        bands[bandOf(timing.durationMs())]++;
    }

    private static int bandOf(int durationMs) {
        int band = 0;
        while (band < BAND_LIMITS_MS.length && durationMs > BAND_LIMITS_MS[band]) {
            band++;
        }
        return band;
    }
}
