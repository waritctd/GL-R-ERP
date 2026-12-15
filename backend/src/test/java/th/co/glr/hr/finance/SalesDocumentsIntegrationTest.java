package th.co.glr.hr.finance;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.math.BigDecimal;
import java.time.LocalDate;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import th.co.glr.hr.auth.EmployeeAuthRepository;
import th.co.glr.hr.common.ApiException;
import th.co.glr.hr.salesdocuments.SalesDocumentsRepository;
import th.co.glr.hr.salesdocuments.SalesDocumentsService;

/** Spec 0015 S8: the การเงิน lists. Who reads them, the money state of an IV, and one row per receipt. */
class SalesDocumentsIntegrationTest extends FinanceDealTestBase {
    private SalesDocumentsService docs;

    @BeforeEach
    void wireDocs() {
        docs = new SalesDocumentsService(new SalesDocumentsRepository(jdbc), new EmployeeAuthRepository(jdbc));
    }

    @Test
    void onlyAccountCeoAndManageAllHoldersRead() {
        for (var denied : new th.co.glr.hr.auth.UserPrincipal[] {salesRep, importUser, employeeUser, hrUser}) {
            assertThatThrownBy(() -> docs.received(null, null, null, null, denied))
                .isInstanceOfSatisfying(ApiException.class, e -> assertThat(e.getStatus().value()).isEqualTo(403));
            assertThatThrownBy(() -> docs.taxInvoices(null, null, null, denied))
                .isInstanceOfSatisfying(ApiException.class, e -> assertThat(e.getStatus().value()).isEqualTo(403));
        }
        docs.received(null, null, null, null, accountUser);
        assertThatThrownBy(() -> docs.received(null, null, null, "Done", accountUser))
            .isInstanceOfSatisfying(ApiException.class, e -> assertThat(e.getStatus().value()).isEqualTo(400));
        // the grant works for a sales person (Sales Support), never for another role
        jdbc.update("INSERT INTO hr.employee_grant (employee_id, capability) SELECT employee_id, 'MANAGE_ALL_SALES_DOCUMENTS' FROM hr.employee WHERE employee_id = :id ON CONFLICT (employee_id, capability) WHERE revoked_at IS NULL DO NOTHING",
            new MapSqlParameterSource("id", salesRep.id()));
        assertThat(docs.taxInvoices(null, null, null, salesRep).rows()).isNotNull();
        // ...and opens a job's Express documents from the received tab (the finance read, read only)
        assertThat(service.get(createTicket("PROCUREMENT"), salesRep)).isNotNull();
        jdbc.update("INSERT INTO hr.employee_grant (employee_id, capability) SELECT employee_id, 'MANAGE_ALL_SALES_DOCUMENTS' FROM hr.employee WHERE employee_id = :id ON CONFLICT (employee_id, capability) WHERE revoked_at IS NULL DO NOTHING",
            new MapSqlParameterSource("id", importUser.id()));
        assertThatThrownBy(() -> docs.received(null, null, null, null, importUser))
            .isInstanceOfSatisfying(ApiException.class, e -> assertThat(e.getStatus().value()).isEqualTo(403));
    }

    @Test
    void receivedIsOneRowPerIncomingReceipt_filteredByTextAndDate() {
        long deal = createTicket("PROCUREMENT");
        insertPayment(deal, "DEPOSIT", new BigDecimal("500.00"));
        insertPayment(deal, "ADJUSTMENT", new BigDecimal("100.00"));
        var rows = docs.received(null, null, null, null, accountUser).rows();
        assertThat(rows).hasSize(1);
        assertThat(rows.get(0).kind()).isEqualTo("DEPOSIT");
        assertThat(rows.get(0).amount()).isEqualByComparingTo("500.00");
        assertThat(rows.get(0).docCode()).isEqualTo("FIN-" + deal + "-DEPOSIT");
        assertThat(rows.get(0).expressDoneAt()).isNull();
        // S9 tick: "done" lists it with who and when, "pending" no longer does
        jdbc.update("UPDATE sales.payment_receipt SET express_done_at = now(), express_done_by = :e WHERE receipt_id = :r",
            new MapSqlParameterSource().addValue("e", accountUser.id()).addValue("r", rows.get(0).receiptId()));
        assertThat(docs.received(null, null, null, "pending", accountUser).rows()).isEmpty();
        var done = docs.received(null, null, null, "done", accountUser).rows();
        assertThat(done).hasSize(1);
        assertThat(done.get(0).expressDoneAt()).isNotNull();
        assertThat(done.get(0).expressDoneByName()).isNotBlank();
        // The number replaces the tick: untick, issue a notice, then pending until it holds an AI number, no tick needed
        jdbc.update("UPDATE sales.payment_receipt SET express_done_at = NULL, express_done_by = NULL WHERE receipt_id = :r",
            new MapSqlParameterSource("r", rows.get(0).receiptId()));
        long noticeId = jdbc.queryForObject("""
            INSERT INTO sales.deposit_notice (ticket_id, version, status, customer_name, deposit_percent, subtotal, deposit_amount,
                vat_percent, vat_amount, total_payable)
            VALUES (:t, 1, 'ISSUED', 'บริษัท ตัวอย่าง จำกัด', 0.3, 1000.00, 300.00, 0.07, 21.00, 321.00)
            RETURNING deposit_notice_id
            """, new MapSqlParameterSource("t", deal), Long.class);
        var waiting = docs.received(null, null, null, "pending", accountUser).rows();
        assertThat(waiting).hasSize(1);
        assertThat(waiting.get(0).noticeKind()).isEqualTo("deposit");
        assertThat(waiting.get(0).noticeId()).isEqualTo(noticeId);
        assertThat(waiting.get(0).docNumber()).isNull();
        jdbc.update("UPDATE sales.deposit_notice SET ai_number = 'AI2699777', ai_date = DATE '2026-12-08' WHERE deposit_notice_id = :n",
            new MapSqlParameterSource("n", noticeId));
        assertThat(docs.received(null, null, null, "pending", accountUser).rows()).isEmpty();
        var numbered = docs.received(null, null, "AI2699777", "done", accountUser).rows();
        assertThat(numbered).hasSize(1);
        assertThat(numbered.get(0).docKind()).isEqualTo("AI");
        assertThat(numbered.get(0).docNumber()).isEqualTo("AI2699777");
        assertThat(numbered.get(0).expressDoneAt()).isNull();
        assertThat(docs.received(null, null, "ลูกค้าทดสอบ", null, accountUser).rows()).hasSize(1);
        assertThat(docs.received(null, null, "ไม่มีชื่อนี้", null, accountUser).rows()).isEmpty();
        assertThat(docs.received(LocalDate.now(java.time.ZoneId.of("Asia/Bangkok")).plusDays(1), null, null, null, accountUser).rows()).isEmpty();
    }

    @Test
    void ivMoneyStateFollowsTheSlipMadeFromTheInvoice() {
        long deal = createTicket("PROCUREMENT");
        invoice(deal, 1, "IV2699001", "AFTER_DELIVERY");
        invoice(deal, 2, "IV2699002", null);
        invoice(deal, 3, "IV2699003", null);
        slipFor(deal, "IV2699002", "RETURNED");
        slipFor(deal, "IV2699003", "PENDING");
        long ivFile = attach(deal, "IV2699001.pdf", "INVOICE");
        jdbc.update("UPDATE sales.delivery_request SET invoice_attachment_id = :a WHERE invoice_number = 'IV2699001'",
            new MapSqlParameterSource("a", ivFile));
        sql("INSERT INTO sales.delivery_request (ticket_id, round_no, status) VALUES (:id, 4, 'DRAFT')", deal); // no number: not listed

        var rows = docs.taxInvoices(null, null, "iv26990", accountUser).rows();
        assertThat(rows).extracting(r -> r.number() + ":" + r.moneyState()).containsExactlyInAnyOrder(
            "IV2699001:PAY_AFTER_DELIVERY", "IV2699002:SLIP_SENT", "IV2699003:SLIP_WAITING");
        assertThat(rows).allMatch(r -> r.kind().equals("IV") && r.ticketId() == deal);
        assertThat(rows).extracting(r -> r.fileId()).containsExactlyInAnyOrder(ivFile, null, null);

        sql("UPDATE sales.payment_slip SET status = 'CONFIRMED' WHERE source_invoice_number = 'IV2699003' AND ticket_id = :id", deal);
        assertThat(docs.taxInvoices(null, null, "IV2699003", accountUser).rows().get(0).moneyState()).isEqualTo("PAID");
    }

    @Test
    void issuedNoticesWithAnAiNumberJoinTheTaxInvoiceList_waitingUntilMoneyIsConfirmed() {
        long deal = createTicket("PROCUREMENT");
        jdbc.update("""
            INSERT INTO sales.deposit_notice (ticket_id, version, status, customer_name, deposit_percent, subtotal, deposit_amount,
                vat_percent, vat_amount, total_payable, ai_number, ai_date)
            VALUES (:t, 1, 'ISSUED', 'บริษัท ตัวอย่าง จำกัด', 0.3, 1000.00, 300.00, 0.07, 21.00, 321.00, 'AI2699901', DATE '2026-12-08')
            """, new MapSqlParameterSource("t", deal));
        invoice(deal, 1, "IV2699901", null);
        var rows = docs.taxInvoices(null, null, "26999", accountUser).rows();
        var ai = rows.stream().filter(r -> r.kind().equals("AI")).toList();
        assertThat(ai).hasSize(1);
        assertThat(ai.get(0).number()).isEqualTo("AI2699901");
        assertThat(ai.get(0).amount()).isEqualByComparingTo("321.00");
        assertThat(ai.get(0).date()).isEqualTo(LocalDate.of(2026, 12, 8));
        assertThat(ai.get(0).moneyState()).isEqualTo("AI_WAITING");
        assertThat(rows).hasSize(2); // the IV beside it
        insertPayment(deal, "DEPOSIT", new BigDecimal("321.00"));
        assertThat(docs.taxInvoices(null, null, "AI2699901", accountUser).rows().get(0).moneyState()).isEqualTo("PAID");
    }

    private void invoice(long ticketId, int round, String number, String paymentState) {
        jdbc.update("""
            INSERT INTO sales.delivery_request (ticket_id, round_no, status, invoice_number, invoice_date, invoice_total, payment_state)
            VALUES (:t, :r, 'INVOICED', :n, DATE '2026-12-06', 48150.00, :p)
            """, new MapSqlParameterSource().addValue("t", ticketId).addValue("r", round).addValue("n", number).addValue("p", paymentState));
    }

    private void slipFor(long ticketId, String invoiceNumber, String status) {
        long slip = new th.co.glr.hr.paymentslip.PaymentSlipRepository(jdbc).insert(ticketId,
            attach(ticketId, invoiceNumber + ".pdf", "PAYMENT_SLIP"), new BigDecimal("48150.00"), LocalDate.of(2026, 12, 6), null,
            salesRepId, invoiceNumber);
        jdbc.update("UPDATE sales.payment_slip SET status = :s, return_reason = CASE WHEN :s = 'RETURNED' THEN 'ยอดไม่ตรง' END WHERE slip_id = :id",
            new MapSqlParameterSource().addValue("s", status).addValue("id", slip));
    }
}
