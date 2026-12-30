package th.co.glr.hr.commission;

import java.math.BigDecimal;

public record InvoiceCalculation(
    BigDecimal actualReceived,
    BigDecimal commissionableBase
) {
    /** A job that carries no VAT (an English quotation): nothing to strip, so the base is the amount received. */
    InvoiceCalculation withoutVat() {
        return new InvoiceCalculation(actualReceived, actualReceived);
    }
}
