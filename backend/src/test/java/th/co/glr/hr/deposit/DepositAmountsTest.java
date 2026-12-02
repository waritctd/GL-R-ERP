package th.co.glr.hr.deposit;

import static org.assertj.core.api.Assertions.assertThat;

import java.math.BigDecimal;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

class DepositAmountsTest {

    // The deposit is the percent of the quotation's VAT-inclusive total. The first two rows are notices that came out
    // 0.01 over when the percent was taken of the subtotal and VAT added after (they paid 45,000.00 / 209,736.45).
    @ParameterizedTest(name = "{0} x {1} -> {2} + {3} = {4}")
    @CsvSource({
        "84112.15,  0.50, 42056.07,  2943.93,  45000.00",
        "392030.75, 0.50, 196015.37, 13721.08, 209736.45",
        // half a satang on the total rounds up (HALF_UP), as the quotation's own total does
        "39601.88,  0.50, 19800.94,  1386.07,  21187.01",
        "10000.00,  0.30, 3000.00,   210.00,   3210.00",
    })
    void depositIsThePercentOfTheVatInclusiveTotal(BigDecimal subtotal, BigDecimal pct, BigDecimal deposit,
                                                   BigDecimal vat, BigDecimal total) {
        var amounts = DepositNoticeRepository.depositAmounts(subtotal, pct, new BigDecimal("0.07"));
        assertThat(amounts.total()).isEqualByComparingTo(total);
        assertThat(amounts.vat()).isEqualByComparingTo(vat);
        assertThat(amounts.deposit()).isEqualByComparingTo(deposit);
        assertThat(amounts.deposit().add(amounts.vat())).isEqualByComparingTo(amounts.total());
    }

    // feedback #88: a typed total is VAT-inclusive; VAT is backed out; 0 and anything over the quotation total is refused
    @org.junit.jupiter.api.Test
    void typedTotalBacksVatOut_andIsLimitedToTheQuotationTotal() {
        var vatPct = new BigDecimal("0.07");
        var amounts = DepositNoticeRepository.typedDepositAmounts(new BigDecimal("84112.15"), new BigDecimal("45000"), vatPct);
        assertThat(amounts.total()).isEqualByComparingTo("45000.00");
        assertThat(amounts.vat()).isEqualByComparingTo("2943.93");
        assertThat(amounts.deposit()).isEqualByComparingTo("42056.07");
        assertThat(DepositNoticeRepository.typedPercent(new BigDecimal("84112.15"), amounts.total(), vatPct)).isEqualByComparingTo("0.5000");
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> DepositNoticeRepository.typedDepositAmounts(
            new BigDecimal("84112.15"), new BigDecimal("90000.01"), vatPct)).isInstanceOf(th.co.glr.hr.common.ApiException.class);
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> DepositNoticeRepository.typedDepositAmounts(
            new BigDecimal("84112.15"), new BigDecimal("0.004"), vatPct)).isInstanceOf(th.co.glr.hr.common.ApiException.class);
    }
}
