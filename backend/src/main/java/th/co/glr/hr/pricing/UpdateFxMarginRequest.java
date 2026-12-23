package th.co.glr.hr.pricing;

import jakarta.validation.constraints.DecimalMax;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Digits;
import jakarta.validation.constraints.NotNull;
import java.math.BigDecimal;

/** {@code marginPct} is a percent, not a fraction: 2.5 means 2.5%. */
public record UpdateFxMarginRequest(
    @NotNull(message = MESSAGE)
    @DecimalMin(value = "0", message = MESSAGE)
    @DecimalMax(value = "20", message = MESSAGE)
    @Digits(integer = 2, fraction = 2, message = "ส่วนเผื่อใส่ทศนิยมได้ไม่เกิน 2 ตำแหน่ง")
    BigDecimal marginPct
) {
    private static final String MESSAGE = "ส่วนเผื่อต้องอยู่ระหว่าง 0 ถึง 20%";
}
