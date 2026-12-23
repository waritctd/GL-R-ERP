package th.co.glr.hr.pricing;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Instant;
import java.time.LocalDate;

public record FxRateDto(
    long id,
    String currency,
    BigDecimal rateToThb,
    LocalDate effectiveDate,
    Instant updatedAt,
    String source,
    Instant fetchedAt,
    /** The CEO's ส่วนเผื่อ in percent (2.5 = 2.5%). Null when the reader may not see it. */
    BigDecimal marginPct
) {
    /** The margin that applies now: a hand-typed rate is final, so only a BOT rate takes one. */
    BigDecimal appliedMarginPct() {
        return "BOT".equals(source) && marginPct != null ? marginPct : BigDecimal.ZERO;
    }

    FxRateDto withoutMargin() {
        return new FxRateDto(id, currency, rateToThb, effectiveDate, updatedAt, source, fetchedAt, null);
    }

    /**
     * What landed cost multiplies a factory price by: the rate plus the margin, at fx_rate's six decimals. Only
     * costing uses it. A selling price converted into a foreign currency DIVIDES by the rate, so a margin there
     * would lower the customer's price; that path keeps {@link #rateToThb()}.
     */
    public CostingRate forCosting() {
        BigDecimal margin = appliedMarginPct();
        BigDecimal rate = margin.signum() == 0 ? rateToThb
            : rateToThb.multiply(BigDecimal.ONE.add(margin.movePointLeft(2))).setScale(6, RoundingMode.HALF_UP);
        return new CostingRate(rate, rateToThb, margin);
    }

    public record CostingRate(BigDecimal rate, BigDecimal baseRate, BigDecimal marginPct) {}
}
