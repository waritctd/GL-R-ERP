package th.co.glr.hr.timing;

import java.time.OffsetDateTime;

/** One finished request. Holds nothing that could point to a person or a record. */
record RequestTiming(OffsetDateTime hourAt, String method, String route, boolean error, int durationMs) {
}
