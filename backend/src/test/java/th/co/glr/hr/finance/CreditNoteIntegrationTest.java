package th.co.glr.hr.finance;

import static org.assertj.core.api.Assertions.assertThat;

import java.math.BigDecimal;
import java.util.List;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import th.co.glr.hr.audit.AuditLogRepository;
import th.co.glr.hr.audit.AuditService;
import th.co.glr.hr.creditnote.CreditNoteDto;
import th.co.glr.hr.creditnote.CreditNoteRepository;
import th.co.glr.hr.creditnote.CreditNoteService;
import th.co.glr.hr.notification.NotificationRepository;
import th.co.glr.hr.notification.SalesNotificationMailer;

/** Spec 0010: a credit note lowers what the deal owes; account alone acts; refunds are money out. */
class CreditNoteIntegrationTest extends FinanceDealTestBase {
    private CreditNoteService notes;

    @BeforeEach
    void wireNotes() {
        var buyers = org.mockito.Mockito.mock(th.co.glr.hr.deposit.DepositNoticeService.class);
        org.mockito.Mockito.when(buyers.quotationBuyer(org.mockito.ArgumentMatchers.any(), org.mockito.ArgumentMatchers.any()))
            .thenReturn(new th.co.glr.hr.deposit.DepositNoticeService.QuotationBuyer("ลูกค้าตัวอย่าง", null, null, true, null));
        notes = new CreditNoteService(new CreditNoteRepository(jdbc), tickets,
            new NotificationRepository(jdbc, SalesNotificationMailer.NO_OP),
            new AuditService(new AuditLogRepository(jdbc), new com.fasterxml.jackson.databind.ObjectMapper()),
            buyers);
    }

    private static CreditNoteDto.CreditNoteIssueRequest request(String quantity, String unitPrice) {
        return new CreditNoteDto.CreditNoteIssueRequest("OTHER", "IV-DEMO-1", null, "SHORT", "ขาด",
            List.of(new CreditNoteDto.CreditLine("กระเบื้อง", new BigDecimal(quantity), "แผ่น", new BigDecimal(unitPrice), null)));
    }

    private static void assertStatus(int status, org.assertj.core.api.ThrowableAssert.ThrowingCallable call) {
        org.assertj.core.api.Assertions.assertThatThrownBy(call).isInstanceOfSatisfying(th.co.glr.hr.common.ApiException.class,
            e -> assertThat(e.getStatus().value()).isEqualTo(status));
    }

    @Test
    void anIssuedNoteLowersTheAmountDue_andARefundPaysBackOnlyTheExcess() {
        long deal = createS15Deal("DEPOSIT_PAID");
        BigDecimal before = tickets.payableAmount(deal);
        var ceo = principal(salesRepId, "ceo");

        assertStatus(403, () -> notes.issue(deal, request("1", "100"), ceo));
        assertStatus(403, () -> notes.issue(deal, request("1", "100"), salesRep));
        assertStatus(403, () -> notes.list(deal, importUser));
        assertStatus(400, () -> notes.issue(deal, request("1", before.toPlainString()), accountUser));

        CreditNoteDto note = notes.issue(deal, request("3", "33.335"), accountUser);
        // 33.335 x 3 = 100.005, rounded once (HALF_UP) to 100.01, VAT 7.00
        assertThat(note.totalAmount()).isEqualByComparingTo("107.01");
        assertThat(tickets.payableAmount(deal)).isEqualByComparingTo(before.subtract(note.totalAmount()));
        assertThat(tickets.payableBeforeCredits(deal)).isEqualByComparingTo(before);
        assertThat(notes.list(deal, salesRep).creditNotes()).hasSize(1);

        // Sales Support (all sales documents grant) reads another rep's notes but never writes one; a plain rep reads none
        var support = principal(createEmployee(new th.co.glr.hr.employee.EmployeeRepository(jdbc,
            new th.co.glr.hr.employee.EmployeeReferenceRepository(jdbc), new th.co.glr.hr.employee.EmployeeCodeGenerator(jdbc)), "ซัพพอร์ต ทดสอบ", "fin-support@glr.co.th"), "sales");
        assertStatus(403, () -> notes.list(deal, support));
        jdbc.getJdbcTemplate().update("INSERT INTO hr.employee_grant (employee_id, capability) SELECT employee_id, 'MANAGE_ALL_SALES_DOCUMENTS' FROM hr.employee WHERE employee_id = " + support.id() + " ON CONFLICT (employee_id, capability) WHERE revoked_at IS NULL DO NOTHING");
        assertThat(notes.list(deal, support).creditNotes()).hasSize(1);
        assertThat(notes.list(deal, support).canManage()).isFalse();
        assertStatus(403, () -> notes.issue(deal, request("1", "1"), support));

        // nothing overpaid yet, so nothing to give back
        assertStatus(400, () -> notes.refund(note.id(), new CreditNoteDto.CreditNoteRefundRequest(BigDecimal.ONE, null, null), accountUser));

        insertPayment(deal, "BALANCE", before);
        assertThat(notes.list(deal, accountUser).refundable()).isEqualByComparingTo("107.01");
        assertStatus(400, () -> notes.refund(note.id(),
            new CreditNoteDto.CreditNoteRefundRequest(new BigDecimal("107.02"), null, null), accountUser));
        notes.refund(note.id(), new CreditNoteDto.CreditNoteRefundRequest(new BigDecimal("107.01"), null, null), accountUser);
        assertThat(tickets.sumPaid(deal)).isEqualByComparingTo(tickets.payableAmount(deal));
        assertThat(notes.list(deal, accountUser).refundable()).isZero();
        assertStatus(409, () -> notes.cancel(note.id(), "พิมพ์ผิด", accountUser));

        CreditNoteDto second = notes.issue(deal, request("1", "10"), accountUser);
        assertThat(notes.cancel(second.id(), "พิมพ์ผิด", accountUser).status()).isEqualTo("CANCELLED");
        assertThat(tickets.payableAmount(deal)).isEqualByComparingTo(before.subtract(note.totalAmount()));
    }

    /** Typing a deal's own invoice number does not get round that invoice's cap. */
    @Test
    void aTypedNumberOfAKnownInvoiceKeepsItsCap() {
        long deal = createS15Deal("DEPOSIT_PAID");
        jdbc.update("""
            INSERT INTO sales.delivery_request (ticket_id, round_no, status, invoice_number, invoice_total)
            VALUES (:t, 1, 'INVOICED', 'IV-DEMO-1', 100.00)""", java.util.Map.of("t", deal));
        notes.issue(deal, request("1", "60"), accountUser);
        // the deal still has room: only that invoice's cap can refuse this one
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> notes.issue(deal, request("1", "60"), accountUser))
            .hasMessageContaining("เกินยอดของ IV-DEMO-1");
    }

    /** The cap counts an earlier credit whether its stored number has the invoice's spacing or not (PR #1473 review). */
    @Test
    void aPaddedInvoiceNumberStillCountsAnEarlierTrimmedCredit() {
        long deal = createS15Deal("DEPOSIT_PAID");
        jdbc.update("""
            INSERT INTO sales.delivery_request (ticket_id, round_no, status, invoice_number, invoice_total)
            VALUES (:t, 1, 'INVOICED', ' IV-DEMO-1 ', 100.00)""", java.util.Map.of("t", deal));
        CreditNoteDto first = notes.issue(deal, request("1", "60"), accountUser);
        // an older credit stored the number as typed, without the spacing
        jdbc.update("UPDATE sales.credit_note SET invoice_number = 'IV-DEMO-1' WHERE credit_note_id = :id",
            java.util.Map.of("id", first.id()));
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> notes.issue(deal, request("1", "60"), accountUser))
            .hasMessageContaining("เกินยอดของ");
    }

    @Test
    void anEnglishQuotationDealCreditsWithoutVat() {
        long deal = createS15Deal("DEPOSIT_PAID");
        jdbc.update("UPDATE sales.quotation SET document_language = 'EN' WHERE ticket_id = :id", java.util.Map.of("id", deal));
        assertThat(notes.list(deal, accountUser).vatPercent()).isZero();
    }

    /** A legacy deal's only document is a deposit notice: the VAT-inclusive total still takes 7% credits. */
    @Test
    void aDepositNoticeOnlyDealCreditsWithVat() {
        long deal = createS15Deal("DEPOSIT_PAID");
        var id = java.util.Map.of("id", deal);
        jdbc.update("DELETE FROM sales.quotation WHERE ticket_id = :id", id);
        jdbc.update("""
            INSERT INTO sales.deposit_notice (ticket_id, version, status, customer_name, deposit_percent,
                subtotal, deposit_amount, vat_percent, vat_amount, total_payable)
            VALUES (:id, 1, 'ISSUED', 'ลูกค้าตัวอย่าง', 0.3, 100.00, 30.00, 0.07, 7.00, 107.00)""", id);

        CreditNoteDto note = notes.issue(deal, request("1", "10"), accountUser);
        assertThat(note.totalAmount()).isEqualByComparingTo("10.70");
    }

    /** Spec 0014 AC-10: the round's frozen buyer wins, found by the invoice number whatever its case or spacing. */
    @Test
    void aTaxInvoiceCreditNoteGoesToTheCustomerFrozenOnTheRound() {
        long deal = createS15Deal("DEPOSIT_PAID");
        jdbc.update("""
            INSERT INTO sales.delivery_request (ticket_id, round_no, status, invoice_number, invoice_total,
                invoice_customer_name, invoice_customer_tax_id, invoice_customer_branch, invoice_customer_address)
            VALUES (:t, 1, 'INVOICED', ' iv-demo-9 ', 100.00, 'บริษัท ชื่อบนใบกำกับ จำกัด', '0100000000555',
                'สำนักงานใหญ่', '1 ถนนทดสอบ')""", java.util.Map.of("t", deal));

        CreditNoteDto note = notes.issue(deal, new CreditNoteDto.CreditNoteIssueRequest("TAX_INVOICE", "IV-DEMO-9", null,
            "SHORT", "ขาด", List.of(new CreditNoteDto.CreditLine("กระเบื้อง", BigDecimal.ONE, "แผ่น", BigDecimal.TEN, null))),
            accountUser);

        assertThat(note.customerName()).isEqualTo("บริษัท ชื่อบนใบกำกับ จำกัด");
        assertThat(note.customerTaxId()).isEqualTo("0100000000555");
        assertThat(note.customerAddress()).isEqualTo("1 ถนนทดสอบ สำนักงานใหญ่");
    }
}
