package th.co.glr.hr.stock;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;

/** One thing that happened to stock. {@code requestKey} is steady per action (e.g. {@code loan:12:issue}), so a retry moves
 * stock once. Quantities are แผ่น; a model and place appears at most once. */
public record StockEventCommand(StockEventType type, LocalDate occurredOn, String reason, String sourceType, Long sourceId,
                                String requestKey, long actorId, List<Line> lines) {
    public record Line(long stockModelId, long stockPlaceId, BigDecimal qtyDelta) {}
}
