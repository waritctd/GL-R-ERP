package th.co.glr.hr.stock;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.List;

/** What the stock screen reads (spec 0031). No cost or price is ever part of these. */
public final class StockDtos {
    private StockDtos() {
    }

    /** One รุ่น. {@code onHand} is แผ่น; a converted number is null when the model has no rate for it. */
    public record ModelRow(long id, String brand, String code, String name, String sizeLabel, String grade, String surface,
                           String collection, String color, String look, BigDecimal onHand, BigDecimal onHandSqm,
                           BigDecimal onHandBoxes, boolean counted, boolean negative, OffsetDateTime lastChangedAt) {}

    public record PlaceQty(String name, String kind, BigDecimal qty) {}

    public record ModelDetail(ModelRow model, BigDecimal pcsPerSqm, BigDecimal pcsPerBox, List<PlaceQty> places) {}

    /** One ledger line. {@code after} is what that place held right after it. */
    public record MovementRow(long id, StockEventType type, String place, BigDecimal change, BigDecimal after,
                              LocalDate occurredOn, OffsetDateTime recordedAt, String who, String reason,
                              String sourceType, Long sourceId) {}

    /** แผ่น to ตร.ม. (1 decimal), rounded once and only for display. */
    static BigDecimal toSqm(BigDecimal pcs, BigDecimal pcsPerSqm) {
        return pcsPerSqm == null ? null : pcs.divide(pcsPerSqm, 1, RoundingMode.HALF_UP);
    }

    /** แผ่น to กล่อง (whole), rounded once and only for display. */
    static BigDecimal toBoxes(BigDecimal pcs, BigDecimal pcsPerBox) {
        return pcsPerBox == null ? null : pcs.divide(pcsPerBox, 0, RoundingMode.HALF_UP);
    }
}
