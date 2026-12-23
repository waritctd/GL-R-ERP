package th.co.glr.hr.stock;

import java.math.BigDecimal;
import java.util.List;

/** What a posted event left behind. A negative place is not an error (owner, 2026-12-24): the caller shows a short warning. */
public record PostedEvent(long stockEventId, List<Result> results) {
    public record Result(long stockModelId, long stockPlaceId, BigDecimal onHandAfter, boolean negative) {}
}
