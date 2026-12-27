package th.co.glr.hr.finance;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.math.BigDecimal;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import th.co.glr.hr.auth.UserPrincipal;
import th.co.glr.hr.common.ApiException;
import th.co.glr.hr.paymentreversal.PaymentReversalDtos;
import th.co.glr.hr.ticket.DealStage;
import th.co.glr.hr.ticket.RecordPaymentRequest;
import th.co.glr.hr.ticket.TicketEventKind;

/** Reversing a payment (drawing UP1): who may, what it gives back, what refuses it, and two at once. */
class FinanceDealPaymentReversalIntegrationTest extends FinanceDealTestBase {

    private static final PaymentReversalDtos.ReverseRequest WRONG_JOB =
        new PaymentReversalDtos.ReverseRequest("RECORDED_WRONG_JOB", "ทดสอบ");

    private FinanceDealService transactional;

    @BeforeEach
    void proxy() {
        transactional = transactional(service);
    }

    @Test
    void aFullyPaidClosedJobGoesBack_theReceiptStays_andItCanBeRecordedAgain() {
        long ticketId = paidInFull();
        long balance = receiptId(ticketId, "BALANCE");

        var preview = transactional.reversalPreview(ticketId, balance, supportRecorder);
        assertThat(preview.blockers()).isEmpty();
        assertThat(preview.paidBefore()).isEqualByComparingTo("107000.00");
        assertThat(preview.paidAfter()).isEqualByComparingTo("53500.00");
        assertThat(preview.paymentStatusAfter()).isEqualTo("DEPOSIT_PAID");
        assertThat(preview.slipReturns()).isTrue();
        assertThat(paymentStatusOf(ticketId)).isEqualTo("FULLY_PAID"); // a preview writes nothing

        FinanceDealDto after = transactional.reversePayment(ticketId, balance, WRONG_JOB, supportRecorder);

        assertThat(after.money().amountPaid()).isEqualByComparingTo("53500.00");
        assertThat(after.money().amountOutstanding()).isEqualByComparingTo("53500.00");
        assertThat(after.money().paymentStatus()).isEqualTo("DEPOSIT_PAID");
        assertThat(after.salesStage()).isEqualTo(DealStage.DELIVERED);
        assertThat(after.money().payments()).extracting(PaymentReversalDtos.ReversalReceipt::kind).containsExactly("DEPOSIT");
        assertThat(after.money().reversedPayments()).singleElement().satisfies(p -> {
            assertThat(p.id()).isEqualTo(balance);
            assertThat(p.reversalReason()).isEqualTo("RECORDED_WRONG_JOB");
            assertThat(p.reversedByName()).isNotBlank();
        });
        assertThat(tickets.findReceiptsByTicket(ticketId)).hasSize(1);
        assertThat(one("SELECT status FROM sales.payment_slip WHERE ticket_id = :id", ticketId)).isEqualTo("PENDING");
        assertThat(one("SELECT COUNT(*) FROM sales.ticket_event WHERE ticket_id = :id AND kind = '"
            + TicketEventKind.PAYMENT_REVERSED + "'", ticketId)).isEqualTo("1");

        // The job carries on: the same slip and the same document number record the money again.
        long slip = Long.parseLong(one("SELECT slip_id FROM sales.payment_slip WHERE ticket_id = :id", ticketId));
        var again = transactional.recordPayment(ticketId, request("BALANCE", "53500.00", "RE-TEST-2"), accountUser, false, slip);
        assertThat(again.money().amountPaid()).isEqualByComparingTo("107000.00");
    }

    @Test
    void reversingTheDepositToo_endsBackAtTheStartOfTheMoney() {
        long ticketId = paidInFull();
        transactional.reversePayment(ticketId, receiptId(ticketId, "BALANCE"), WRONG_JOB, accountUser);
        var after = transactional.reversePayment(ticketId, receiptId(ticketId, "DEPOSIT"), WRONG_JOB, accountUser);

        assertThat(after.money().amountPaid()).isEqualByComparingTo("0");
        assertThat(after.money().paymentStatus()).isEqualTo("CUSTOMER_CONFIRMED");
    }

    @Test
    void theOnlyDepositTakenBack_leavesTheDepositStage_andTakesExactlyItsAmountOffTheForecast() {
        long ticketId = createS15Deal("DEPOSIT_PAID");
        tickets.updateSalesStage(ticketId, DealStage.DEPOSIT_RECEIVED);
        tickets.addEvent(ticketId, accountUser.id(), accountUser.name(), TicketEventKind.STAGE_CHANGED,
            DealStage.ORDER_RECEIVED, DealStage.DEPOSIT_RECEIVED, null);
        insertPayment(ticketId, "DEPOSIT", new BigDecimal("80000.00"));
        long receipt = receiptId(ticketId, "DEPOSIT");
        // A receipt from before V254 (no stored deltas): it filled one 50,000 row and put 30,000 on the next.
        var params = new MapSqlParameterSource("id", ticketId).addValue("r", receipt).addValue("by", accountUser.id());
        jdbc.update("""
            INSERT INTO sales.expected_payment (ticket_id, kind, amount, expected_week, status, receipt_id, received_amount, created_by)
            VALUES (:id, 'DEPOSIT', 50000, DATE '2026-09-07', 'RECEIVED', :r, 50000, :by),
                   (:id, 'BALANCE', 57000, DATE '2026-09-14', 'OPEN', NULL, 30000, :by)
            """, params);

        var after = transactional.reversePayment(ticketId, receipt, WRONG_JOB, accountUser);

        assertThat(after.salesStage()).isEqualTo(DealStage.ORDER_RECEIVED);
        assertThat(one("SELECT SUM(received_amount) FROM sales.expected_payment WHERE ticket_id = :id", ticketId))
            .isEqualTo("0.00");
        assertThat(one("SELECT COUNT(*) FROM sales.expected_payment WHERE ticket_id = :id AND status = 'OPEN'", ticketId))
            .isEqualTo("2");
    }

    @Test
    void onlyMoneyRecordersMayReverse_everyoneElseIsRefusedAndNothingChanges() {
        long ticketId = paidInFull();
        long balance = receiptId(ticketId, "BALANCE");
        UserPrincipal ceo = principal(accountUser.id(), "ceo");

        for (UserPrincipal actor : List.of(salesRep, salesManager, ceo, importUser, hrUser, employeeUser, readAllHolder)) {
            assertThatThrownBy(() -> transactional.reversalPreview(ticketId, balance, actor))
                .as("preview as %s", actor.role()).isInstanceOfSatisfying(ApiException.class,
                    e -> assertThat(e.getStatus()).isEqualTo(HttpStatus.FORBIDDEN));
            assertThatThrownBy(() -> transactional.reversePayment(ticketId, balance, WRONG_JOB, actor))
                .as("reverse as %s", actor.role()).isInstanceOfSatisfying(ApiException.class,
                    e -> assertThat(e.getStatus()).isEqualTo(HttpStatus.FORBIDDEN));
        }
        assertThat(receiptCount(ticketId)).isEqualTo(2);
        assertThat(service.get(ticketId, ceo).money().canReversePayments()).isFalse();
        assertThat(service.get(ticketId, accountUser).money().canReversePayments()).isTrue();
    }

    @Test
    void closeConfirmationAndADeductingInvoiceAndASettledBillingNote_areListedAndRefuse() {
        long ticketId = paidInFull();
        sql("UPDATE sales.ticket SET close_confirmed_at = now() WHERE ticket_id = :id", ticketId);
        sql("""
            INSERT INTO sales.remaining_invoice (ticket_id, status, base_number, doc_number, issued_at, deposit_deduction)
            VALUES (:id, 'ISSUED', 'GLR-TEST', 'GLR-TEST-1', now(), 53500.00)
            """, ticketId);
        long deposit = receiptId(ticketId, "DEPOSIT");

        var preview = transactional.reversalPreview(ticketId, deposit, accountUser);

        assertThat(preview.blockers()).extracting(PaymentReversalDtos.ReversalBlocker::code)
            .containsExactly("CLOSE_CONFIRMED", "REMAINING_INVOICE");
        assertThatThrownBy(() -> transactional.reversePayment(ticketId, deposit, WRONG_JOB, accountUser))
            .isInstanceOfSatisfying(ApiException.class, e -> assertThat(e.getStatus()).isEqualTo(HttpStatus.CONFLICT));
        assertThat(receiptCount(ticketId)).isEqualTo(2);
        // The invoice took the deposit off, not the later balance money.
        assertThat(transactional.reversalPreview(ticketId, receiptId(ticketId, "BALANCE"), accountUser).blockers())
            .extracting(PaymentReversalDtos.ReversalBlocker::code).containsExactly("CLOSE_CONFIRMED");
    }

    @Test
    void moneyFromATaxInvoiceIsPointedAtItsOwnUndo() {
        long ticketId = paidInFull();
        long balance = receiptId(ticketId, "BALANCE");
        sql("UPDATE sales.payment_receipt SET source = 'TAX_INVOICE' WHERE ticket_id = :id AND kind = 'BALANCE'", ticketId);

        assertThat(transactional.reversalPreview(ticketId, balance, accountUser).blockers())
            .extracting(PaymentReversalDtos.ReversalBlocker::code).containsExactly("TAX_INVOICE");
    }

    @Test
    void twoReversalsAtOnce_takeTheMoneyOffOnce() {
        long ticketId = paidInFull();
        long balance = receiptId(ticketId, "BALANCE");

        var one = CompletableFuture.supplyAsync(() -> attempt(ticketId, balance, accountUser));
        var two = CompletableFuture.supplyAsync(() -> attempt(ticketId, balance, supportRecorder));

        assertThat(List.of(one.join(), two.join())).containsExactlyInAnyOrder(true, false);
        assertThat(tickets.sumPaid(ticketId)).isEqualByComparingTo("53500.00");
        assertThat(one("SELECT COUNT(*) FROM sales.ticket_event WHERE ticket_id = :id AND kind = 'PAYMENT_REVERSED'",
            ticketId)).isEqualTo("1");
    }

    private boolean attempt(long ticketId, long receiptId, UserPrincipal actor) {
        try {
            transactional.reversePayment(ticketId, receiptId, WRONG_JOB, actor);
            return true;
        } catch (ApiException refused) {
            assertThat(refused.getStatus()).isEqualTo(HttpStatus.CONFLICT);
            return false;
        }
    }

    /** 107,000 payable: a deposit typed in, the balance recorded from a slip, the job closed and paid in full. */
    private long paidInFull() {
        long ticketId = createS15Deal("DEPOSIT_PAID");
        insertPayment(ticketId, "DEPOSIT", new BigDecimal("53500.00"));
        transactional.recordPayment(ticketId, request("BALANCE", "53500.00", "RE-TEST-2"), accountUser, false,
            waitingSlip(ticketId, "53500.00"));
        tickets.updatePaymentStatusUnchecked(ticketId, "FULLY_PAID");
        tickets.updateSalesStage(ticketId, DealStage.CLOSED_PAID);
        tickets.addEvent(ticketId, accountUser.id(), accountUser.name(), TicketEventKind.STAGE_CHANGED,
            DealStage.DELIVERED, DealStage.CLOSED_PAID, null);
        return ticketId;
    }

    private static RecordPaymentRequest request(String kind, String amount, String ref) {
        return new RecordPaymentRequest(kind, new BigDecimal(amount), null, null, null, ref, false);
    }

    private long receiptId(long ticketId, String kind) {
        return jdbc.queryForObject("SELECT receipt_id FROM sales.payment_receipt WHERE ticket_id = :id AND kind = :k",
            new MapSqlParameterSource("id", ticketId).addValue("k", kind), Long.class);
    }

    private String one(String query, long ticketId) {
        return jdbc.queryForObject(query, new MapSqlParameterSource("id", ticketId), String.class);
    }
}
