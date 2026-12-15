package th.co.glr.hr.ticket;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Instant;
import java.util.List;
import org.junit.jupiter.api.Test;
import th.co.glr.hr.ticket.JobPathDto.Step;

class JobPathBuilderTest {
    private static final Instant T = Instant.parse("2026-12-01T03:00:00Z");

    /** Facts of a job at the stage, with the evidence given; everything else empty. */
    private static JobPathFacts facts(String stage, String lifecycle, String deposit, boolean pricing, boolean ir,
                                      Instant quote, Instant order, Instant depositReceived, Instant remaining) {
        return facts(stage, lifecycle, deposit, null, pricing, ir, quote, order, depositReceived, remaining);
    }

    private static JobPathFacts facts(String stage, String lifecycle, String deposit, String payment, boolean pricing,
                                      boolean ir, Instant quote, Instant order, Instant depositReceived, Instant remaining) {
        return new JobPathFacts(stage, lifecycle, deposit, payment, T, "เซลล์",
            pricing, null, null, quote, "เซลล์", order, null, null, null, null, null, null, null, depositReceived, "บัญชี",
            ir, null, null, remaining, "เซลล์",
            null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null,
            false, false, !ir); // no import request stands in for "no goods source chosen"
    }

    private static Step at(List<Step> steps, int no) {
        return steps.get(no - 1);
    }

    @Test
    void jobWaitingForRemainingInvoiceIsAtStepTen() {
        List<Step> s = JobPathBuilder.build(7, facts("PROCUREMENT", "ACTIVE", "REQUIRED", true, true, T, T, T, null));
        assertThat(s).hasSize(18);
        // the stage proves steps 1-8 done; step 9 (goods in) is still open, so it is the current one
        assertThat(at(s, 8).state()).isEqualTo("DONE");
        assertThat(at(s, 9).state()).isEqualTo("CURRENT");
        assertThat(at(s, 9).blockedBy()).isEqualTo("รอสินค้าเข้าคลัง");
        assertThat(at(s, 10).state()).isEqualTo("WAITING");
        assertThat(at(s, 10).link()).isEqualTo("/tickets/7?tab=money");
        // request #133: no goods source chosen and no import request, so the rep acts, not the import team
        Step undecided = at(JobPathBuilder.build(7, facts("PROCUREMENT", "ACTIVE", "REQUIRED", true, false, T, T, T, null)), 9);
        assertThat(undecided.lane()).isEqualTo("sales");
        assertThat(undecided.blockedBy()).isEqualTo("ยังไม่ได้เลือกที่มาสินค้า กด \"จัดซื้อสินค้า\"");
        assertThat(at(s, 9).lane()).isEqualTo("import");
        // an all-import choice is made but the import request is not issued yet: the button is gone, import's turn
        Step decided = at(JobPathBuilder.build(7, new JobPathFacts("PROCUREMENT", "ACTIVE", "REQUIRED", null, T, "เซลล์",
            true, null, null, T, "เซลล์", T, null, null, null, null, null, null, null, T, "บัญชี",
            false, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null,
            null, null, false, false, false)), 9);
        assertThat(decided.lane()).isEqualTo("import");
        assertThat(decided.blockedBy()).isEqualTo("รอสินค้าเข้าคลัง");
    }

    @Test
    void anAiNumberAwaitingMoneyIsSaidOnItsStepEvenWhenDone() {
        List<Step> s = JobPathBuilder.build(7, new JobPathFacts("ORDER_RECEIVED", "ACTIVE", "REQUIRED", null, T, "เซลล์",
            true, T, "เซลล์", T, "เซลล์", T, "เซลล์", T, "เซลล์", null, null, T, "บัญชี", null, null,
            false, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null,
            null, null, true, false, false));
        assertThat(at(s, 7).state()).isEqualTo("DONE");
        assertThat(at(s, 7).blockedBy()).isEqualTo("ออก AI แล้ว รอรับเงิน");
        // a dead job expects no money
        assertThat(at(JobPathBuilder.build(7, new JobPathFacts("ORDER_RECEIVED", "CANCELLED", "REQUIRED", null, T, "เซลล์",
            true, T, "เซลล์", T, "เซลล์", T, "เซลล์", T, "เซลล์", null, null, T, "บัญชี", null, null,
            false, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null,
            null, null, true, false, false)), 7).blockedBy()).isNull();
    }

    @Test
    void noDepositNoFactoryPriceNoImportAreSkippedAndLostJobHasNoCurrentStep() {
        List<Step> s = JobPathBuilder.build(8, facts("DELIVERY_SCHEDULING", "ACTIVE", "NOT_REQUIRED", false, false, T, T, null, null));
        assertThat(at(s, 2).state()).isEqualTo("SKIPPED");
        assertThat(at(s, 5).state()).isEqualTo("SKIPPED");
        assertThat(at(s, 8).state()).isEqualTo("SKIPPED");
        assertThat(at(s, 9).state()).isEqualTo("SKIPPED");
        assertThat(at(s, 10).state()).isEqualTo("CURRENT");
        List<Step> lost = JobPathBuilder.build(8, facts("NEGOTIATION", "CLOSED_LOST", "REQUIRED", false, false, T, null, null, null));
        assertThat(lost).noneMatch(x -> "CURRENT".equals(x.state()));
        // a price request still waiting beside an approved quotation does not hold the job at step 2
        List<Step> waiting = JobPathBuilder.build(8, facts("QUOTE_OWNER", "ACTIVE", "REQUIRED", true, false, T, null, null, null));
        assertThat(at(waiting, 2).state()).isEqualTo("SKIPPED");
        assertThat(at(waiting, 4).state()).isEqualTo("CURRENT");
    }

    @Test
    void stageDoesNotTickDepositStepsWhenThePaymentTrackSaysTheDepositIsNotIn() {
        List<Step> unpaid = JobPathBuilder.build(9, facts("PROCUREMENT", "ACTIVE", "REQUIRED", "CUSTOMER_CONFIRMED", true, true, T, T, null, null));
        for (int no = 1; no <= 4; no++) {
            assertThat(at(unpaid, no).state()).isEqualTo("DONE");
        }
        assertThat(at(unpaid, 5).state()).isEqualTo("CURRENT");
        for (int no = 6; no <= 8; no++) {
            assertThat(at(unpaid, no).state()).isNotEqualTo("DONE");
        }
        List<Step> received = JobPathBuilder.build(9, facts("PROCUREMENT", "ACTIVE", "REQUIRED", "CUSTOMER_CONFIRMED", true, true, T, T, T, null));
        for (int no = 5; no <= 8; no++) {
            assertThat(at(received, no).state()).isEqualTo("DONE");
        }
        for (String payment : new String[] {"DEPOSIT_PAID", null}) {
            List<Step> s = JobPathBuilder.build(9, facts("PROCUREMENT", "ACTIVE", "REQUIRED", payment, true, true, T, T, null, null));
            for (int no = 5; no <= 8; no++) {
                assertThat(at(s, no).state()).isEqualTo("DONE");
            }
        }
    }
}
