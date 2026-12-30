package th.co.glr.hr.deposit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import th.co.glr.hr.auth.UserPrincipal;
import th.co.glr.hr.common.ApiException;
import th.co.glr.hr.customer.CustomerRepository;
import th.co.glr.hr.customerquotation.CustomerQuotationRepository;
import th.co.glr.hr.notification.NotificationRepository;
import th.co.glr.hr.notification.SalesNotificationMailer;
import th.co.glr.hr.support.AbstractPostgresIntegrationTest;
import th.co.glr.hr.support.RecordingSalesMailer;
import th.co.glr.hr.ticket.TicketRepository;

/**
 * W5-01 (walk 5): a deal quoted with no deposit (0% / WAIVED / CREDIT_CUSTOMER) on the NEW quotation engine
 * (PRICING_REQUEST- or DEAL_DIRECT-origin rows in sales.quotation) has no legacy CustomerQuotation and no
 * deposit notice, so the remaining-invoice resolver found nothing to bill and answered 409 for every such deal.
 * The "answered quotation" is the same one payable reads (TicketRepository#ANSWERED_QUOTATION_SQL); the invoice
 * is for the full payable with no deposit deduction, VAT = round2(net x 7%) on its own document.
 */
class RemainingInvoiceNewEngineZeroDepositIntegrationTest extends AbstractPostgresIntegrationTest {

    private TicketRepository tickets;
    private RemainingInvoiceService remainingInvoices;
    private DepositNoticeService depositNotices;
    private RecordingSalesMailer mailer;
    private long employeeId;
    private UserPrincipal owner;
    private int seq;

    @BeforeEach
    void wire() {
        tickets = new TicketRepository(jdbc);
        mailer = new RecordingSalesMailer(jdbc);
        CustomerQuotationRepository quotations = new CustomerQuotationRepository(jdbc);
        depositNotices = new DepositNoticeService(new DepositNoticeRepository(jdbc), tickets,
            new NotificationRepository(jdbc, SalesNotificationMailer.NO_OP), new DepositNoticePdfRenderer(),
            new CustomerRepository(jdbc), quotations, th.co.glr.hr.support.DocumentBundles.noDownload(jdbc), new th.co.glr.hr.deposit.RemainingInvoiceRepository(jdbc));
        remainingInvoices = new RemainingInvoiceService(new RemainingInvoiceRepository(jdbc), depositNotices, tickets,
            new RemainingInvoicePdfRenderer(), new NotificationRepository(jdbc, mailer));
        employeeId = jdbc.queryForObject("""
            INSERT INTO hr.employee (employee_code, first_name_th, last_name_th)
            VALUES ('RI0-OWN', 'ทดสอบ', 'ใบแจ้งหนี้') RETURNING employee_id
            """, Map.of(), Long.class);
        owner = new UserPrincipal(employeeId, "ri0@glr.co.th", "owner", "sales", employeeId, true,
            LocalDate.of(2020, 1, 1), false, null, false);
    }

    @Test
    void zeroPercentPcrDeal_issuesTheInvoiceForTheFullPayable() {
        long ticket = deal("NOT_REQUIRED");
        long q = quotation(ticket, "PRICING_REQUEST", "ACCEPTED", "1000.00");
        line(q, 1, "กระเบื้อง A", "10", "60.00");
        line(q, 2, "กระเบื้อง B", "5", "80.00");
        // Ploy 12-02: no confirmed order (no payment track), no remaining invoice.
        jdbc.update("UPDATE sales.ticket SET payment_status = NULL WHERE ticket_id = :t", Map.of("t", ticket));
        assertThatThrownBy(() -> remainingInvoices.createDraft(ticket, null, owner))
            .isInstanceOfSatisfying(ApiException.class, e -> assertThat(e.getMessage()).contains("ยืนยันคำสั่งซื้อ"));
        jdbc.update("UPDATE sales.ticket SET payment_status = 'CUSTOMER_CONFIRMED' WHERE ticket_id = :t", Map.of("t", ticket));

        var draft = remainingInvoices.createDraft(ticket, null, owner);

        assertThat(draft.itemsTotal()).isEqualByComparingTo("1000.00");
        assertThat(draft.depositDeduction()).isEqualByComparingTo("0");
        assertThat(draft.netAmount()).isEqualByComparingTo("1000.00");
        assertThat(draft.vatAmount()).isEqualByComparingTo("70.00");
        assertThat(draft.grandTotal()).as("= the deal's payable").isEqualByComparingTo(tickets.payableAmount(ticket));
        assertThat(draft.items()).hasSize(2);
        assertThat(remainingInvoices.issue(draft.id(), owner).status()).isEqualTo("ISSUED");
    }

    // The quotation page names the quotation it is showing: a confirmed direct quotation is billed like no id at all.
    @Test
    void theQuotationPagesOwnDirectQuotationId_isAccepted_andStoredLikeTheDealPages() {
        long ticket = deal("NOT_REQUIRED");
        long q = quotation(ticket, "DEAL_DIRECT", "APPROVED", "1000.00");
        line(q, 1, "กระเบื้อง A", "10", "100.00");
        jdbc.update("""
            INSERT INTO sales.ticket_event (ticket_id, actor_id, actor_name, kind, related_document_type, related_document_id)
            VALUES (:t, :by, 'ทดสอบ', 'DEAL_PROMOTED_FROM_QUOTATION', 'QUOTATION', :q)""",
            Map.of("t", ticket, "by", employeeId, "q", q));
        var body = new RemainingInvoiceDraftRequest(q, null, null, null, null, null, null, null, null);

        assertThat(depositNotices.getRemainingInvoiceOptions(ticket, q, owner).itemsTotal()).isEqualByComparingTo("1000.00");
        var draft = remainingInvoices.createDraft(ticket, body, owner);

        assertThat(draft.customerQuotationId()).as("one chain with the deal page's invoices").isNull();
        assertThat(remainingInvoices.issue(draft.id(), owner).status()).isEqualTo("ISSUED");
        // another quotation of the same deal, not the confirmed one
        long other = quotation(ticket, "DEAL_DIRECT", "APPROVED", "5.00");
        assertThatThrownBy(() -> depositNotices.getRemainingInvoiceOptions(ticket, other, owner))
            .isInstanceOfSatisfying(ApiException.class, e -> assertThat(e.getStatus()).isEqualTo(HttpStatus.BAD_REQUEST));
    }

    // Ploy 11-20: the deposit a rep entered for a deal ordered before the portal is money received, so the remaining invoice
    // deducts it (pre-VAT, so the customer pays the quotation less what was received), never billing it a second time.
    @Test
    void preportalDeal_remainingInvoiceDeductsTheMoneyReceivedIncludingThePreportalDeposit() {
        long ticket = deal("NOT_REQUIRED");
        jdbc.update("UPDATE sales.ticket SET pre_portal = TRUE WHERE ticket_id = :t", Map.of("t", ticket));
        jdbc.update("""
            INSERT INTO sales.payment_receipt (ticket_id, kind, amount, recorded_by, source)
            VALUES (:t, 'DEPOSIT', 321.00, :by, 'PRE_PORTAL')
            """, new MapSqlParameterSource().addValue("t", ticket).addValue("by", employeeId));
        long q = quotation(ticket, "PRICING_REQUEST", "ACCEPTED", "1000.00");
        line(q, 1, "กระเบื้อง A", "10", "100.00");

        var draft = remainingInvoices.createDraft(ticket, null, owner);

        assertThat(draft.depositDeduction()).as("321 received / 1.07").isEqualByComparingTo("300.00");
        assertThat(draft.netAmount()).isEqualByComparingTo("700.00");
        assertThat(draft.grandTotal()).as("payable 1070 less the 321 received").isEqualByComparingTo("749.00");
    }
    // Owner ruling 12-16: a hand data move marked jobs NOT_REQUIRED + the pre-portal reason without pre_portal. Their invoice
    // deducts the deposit recorded as an ordinary receipt, and warns while none is recorded. A real ไม่รับมัดจำ job bills in full.
    @Test
    void outsideDepositByPolicyReason_deductsTheRecordedReceipt_andWarnsWhileNoneIsRecorded() {
        long moved = deal("NOT_REQUIRED");
        jdbc.update("UPDATE sales.ticket SET deposit_policy_reason = :r WHERE ticket_id = :t",
            Map.of("t", moved, "r", TicketRepository.PRE_PORTAL_POLICY_REASON));
        long q = quotation(moved, "PRICING_REQUEST", "ACCEPTED", "100000.00");
        line(q, 1, "กระเบื้อง A", "10", "10000.00");

        var none = depositNotices.getRemainingInvoiceOptions(moved, owner);
        assertThat(none.depositAmount()).isEqualByComparingTo("0");
        assertThat(none.outsideDepositMissing()).isTrue();

        jdbc.update("""
            INSERT INTO sales.payment_receipt (ticket_id, kind, amount, recorded_by) VALUES (:t, 'DEPOSIT', 30000.00, :by)""",
            Map.of("t", moved, "by", employeeId));
        var recorded = depositNotices.getRemainingInvoiceOptions(moved, owner);
        assertThat(recorded.depositAmount()).as("30,000 / 1.07").isEqualByComparingTo("28037.38");
        assertThat(recorded.outsideDepositMissing()).isFalse();

        long real = deal("NOT_REQUIRED");
        jdbc.update("UPDATE sales.ticket SET deposit_policy_reason = 'ใบเสนอราคา QT-X: ไม่รับมัดจำ' WHERE ticket_id = :t", Map.of("t", real));
        long q2 = quotation(real, "PRICING_REQUEST", "ACCEPTED", "100000.00");
        line(q2, 1, "กระเบื้อง A", "10", "10000.00");
        var plain = depositNotices.getRemainingInvoiceOptions(real, owner);
        assertThat(plain.depositAmount()).isEqualByComparingTo("0");
        assertThat(plain.outsideDepositMissing()).isFalse();
    }

    // Owner ruling 16 Dec: on an outside-deposit job, money paid against a round tax invoice is deducted too, however recorded.
    @Test
    void outsideDepositJob_deductsARoundTaxInvoiceReceiptAlongsideTheDeposit() {
        long ticket = deal("NOT_REQUIRED");
        jdbc.update("UPDATE sales.ticket SET deposit_policy_reason = :r WHERE ticket_id = :t",
            Map.of("t", ticket, "r", TicketRepository.PRE_PORTAL_POLICY_REASON));
        long q = quotation(ticket, "PRICING_REQUEST", "ACCEPTED", "100000.00");
        line(q, 1, "กระเบื้อง A", "10", "10000.00");
        jdbc.update("INSERT INTO sales.payment_receipt (ticket_id, kind, amount, recorded_by) VALUES (:t, 'DEPOSIT', 30000.00, :by)",
            Map.of("t", ticket, "by", employeeId));
        jdbc.update("""
            INSERT INTO sales.payment_receipt (ticket_id, kind, amount, recorded_by, source, receipt_ref)
            VALUES (:t, 'BALANCE', 7000.00, :by, 'TAX_INVOICE', :ref)""",
            Map.of("t", ticket, "by", employeeId, "ref", "IV-DEMO-" + ticket));

        assertThat(depositNotices.getRemainingInvoiceOptions(ticket, owner).depositAmount())
            .as("(30,000 + 7,000) / 1.07").isEqualByComparingTo("34579.44");
    }

    // An EN quotation carries no VAT (payable reads it as 0%): the invoice must not add 7%, before or after issue
    // (once issued, payable follows the document - a wrong 7% here would bill the customer extra).
    @Test
    void zeroPercentEnglishDeal_hasNoVat_andTheInvoiceEqualsPayableBeforeAndAfterIssue() {
        long ticket = deal("NOT_REQUIRED");
        long q = quotation(ticket, "PRICING_REQUEST", "ACCEPTED", "1000.00");
        jdbc.update("UPDATE sales.quotation SET document_language = 'EN' WHERE quotation_id = :q", Map.of("q", q));
        line(q, 1, "Tile A", "10", "100.00");
        BigDecimal payable = tickets.payableAmount(ticket);
        assertThat(payable).as("fixture: an EN quotation has no VAT").isEqualByComparingTo("1000.00");

        var draft = remainingInvoices.createDraft(ticket, null, owner);

        assertThat(draft.vatAmount()).isEqualByComparingTo("0");
        assertThat(draft.grandTotal()).isEqualByComparingTo(payable);
        var issued = remainingInvoices.issue(draft.id(), owner);
        assertThat(issued.vatAmount()).isEqualByComparingTo("0");
        assertThat(tickets.payableAmount(ticket)).as("payable follows the issued document").isEqualByComparingTo("1000.00");
    }

    // PIN: a deal WITH a deposit is unchanged - no issued notice means no remaining invoice (never billed in full).
    @Test
    void aDealWithADeposit_andNoIssuedNotice_stillCannotInvoice() {
        long ticket = deal("REQUIRED");
        long q = quotation(ticket, "PRICING_REQUEST", "ACCEPTED", "1000.00");
        line(q, 1, "กระเบื้อง A", "10", "100.00");

        assertThatThrownBy(() -> remainingInvoices.createDraft(ticket, null, owner))
            .isInstanceOfSatisfying(ApiException.class, e -> assertThat(e.getStatus()).isEqualTo(HttpStatus.CONFLICT));
    }

    // Feedback #112: the customer transferred straight after the quotation and account recorded it with no deposit
    // notice. A notice can no longer be issued then, so the remaining invoice deducts the money received instead.
    @Test
    void aDealWithADeposit_paidWithoutANotice_invoicesTheRest() {
        for (String language : List.of("TH", "EN")) {
            long ticket = deal("REQUIRED");
            long q = quotation(ticket, "PRICING_REQUEST", "ACCEPTED", "1000.00");
            jdbc.update("UPDATE sales.quotation SET document_language = :l WHERE quotation_id = :q",
                Map.of("l", language, "q", q));
            line(q, 1, "กระเบื้อง A", "10", "100.00");
            BigDecimal payable = tickets.payableAmount(ticket);
            jdbc.update("UPDATE sales.ticket SET payment_status = 'DEPOSIT_PAID' WHERE ticket_id = :t", Map.of("t", ticket));
            jdbc.update("""
                INSERT INTO sales.payment_receipt (ticket_id, kind, amount, recorded_by)
                VALUES (:t, 'DEPOSIT', 321.00, :by)""", Map.of("t", ticket, "by", employeeId));
            // a delivery round's tax invoice is billed inside the balance: never deducted again
            jdbc.update("""
                INSERT INTO sales.payment_receipt (ticket_id, kind, amount, recorded_by, source, receipt_ref)
                VALUES (:t, 'BALANCE', 100.00, :by, 'TAX_INVOICE', :ref)""",
                Map.of("t", ticket, "by", employeeId, "ref", "IV-DEMO-" + ticket));

            var draft = remainingInvoices.createDraft(ticket, null, owner);

            assertThat(draft.depositDeduction()).isEqualByComparingTo("TH".equals(language) ? "300.00" : "321.00");
            assertThat(draft.grandTotal()).as("round money is inside this balance").isEqualByComparingTo(payable.subtract(new BigDecimal("321.00")));
            var issued = remainingInvoices.issue(draft.id(), owner);
            assertThat(tickets.payableAmount(ticket)).as("issuing changes nothing owed").isEqualByComparingTo(payable);

            // the balance arrives; editing the issued invoice neither fails nor deducts that money too
            jdbc.update("""
                INSERT INTO sales.payment_receipt (ticket_id, kind, amount, recorded_by)
                VALUES (:t, 'BALANCE', :a, :by)""",
                Map.of("t", ticket, "a", issued.grandTotal(), "by", employeeId));
            jdbc.update("UPDATE sales.ticket SET payment_status = 'FULLY_PAID' WHERE ticket_id = :t", Map.of("t", ticket));
            assertThat(remainingInvoices.updateDraft(issued.id(), null, owner).grandTotal())
                .isEqualByComparingTo(issued.grandTotal());
        }
    }

    @Test
    void aDraftStaysIssuableAfterTheFinalPayment() {
        long ticket = deal("REQUIRED");
        long q = quotation(ticket, "PRICING_REQUEST", "ACCEPTED", "1000.00");
        line(q, 1, "กระเบื้อง A", "10", "100.00");
        String receipt = "INSERT INTO sales.payment_receipt (ticket_id, kind, amount, recorded_by) VALUES (:t, :k, :a, :by)";
        jdbc.update(receipt, Map.of("t", ticket, "k", "DEPOSIT", "a", new BigDecimal("321.00"), "by", employeeId));
        jdbc.update("UPDATE sales.ticket SET payment_status = 'DEPOSIT_PAID' WHERE ticket_id = :t", Map.of("t", ticket));
        var draft = remainingInvoices.createDraft(ticket, null, owner);
        jdbc.update(receipt, Map.of("t", ticket, "k", "BALANCE", "a", new BigDecimal("749.00"), "by", employeeId));
        jdbc.update("UPDATE sales.ticket SET payment_status = 'FULLY_PAID' WHERE ticket_id = :t", Map.of("t", ticket));

        var issued = remainingInvoices.issue(draft.id(), owner);
        assertThat(issued.grandTotal()).isEqualByComparingTo("749.00");
        // editing the issued invoice must not now count the final payment as advance
        assertThat(remainingInvoices.updateDraft(issued.id(), null, owner).grandTotal()).isEqualByComparingTo("749.00");
    }

    // A Thai balance of 0.01 rounds to no VAT; the deduction still carries 7%.
    @Test
    void aTinyThaiBalance_keepsVatOnTheDeduction() {
        long ticket = deal("REQUIRED");
        long q = quotation(ticket, "PRICING_REQUEST", "ACCEPTED", "1000.01");
        line(q, 1, "กระเบื้อง A", "1", "1000.01");
        BigDecimal payable = tickets.payableAmount(ticket);
        jdbc.update("UPDATE sales.ticket SET payment_status = 'DEPOSIT_PAID' WHERE ticket_id = :t", Map.of("t", ticket));
        jdbc.update("""
            INSERT INTO sales.payment_receipt (ticket_id, kind, amount, recorded_by)
            VALUES (:t, 'DEPOSIT', 1070.00, :by)""", Map.of("t", ticket, "by", employeeId));

        var issued = remainingInvoices.issue(remainingInvoices.createDraft(ticket, null, owner).id(), owner);

        assertThat(tickets.payableAmount(ticket)).isEqualByComparingTo(payable);
        // the invoice's own quotation decides its VAT, not a later English one on the deal
        jdbc.update("UPDATE sales.remaining_invoice SET customer_quotation_id = :q WHERE id = :id",
            Map.of("q", q, "id", issued.id()));
        long later = quotation(ticket, "PRICING_REQUEST", "ACCEPTED", "1000.01");
        jdbc.update("UPDATE sales.quotation SET document_language = 'EN', accepted_at = now() WHERE quotation_id = :q",
            Map.of("q", later));
        assertThat(tickets.payableAmount(ticket)).isEqualByComparingTo(payable);
    }

    // A payment made after a round's invoice pays that invoice: the next round must not deduct it as deposit again.
    @Test
    void moneyReceivedAfterARoundInvoice_isNotDeductedAgain() {
        // (the round invoice is stored as superseded so a plain draft may be built from its history)
        long ticket = deal("REQUIRED");
        line(quotation(ticket, "PRICING_REQUEST", "ACCEPTED", "1000.00"), 1, "กระเบื้อง A", "10", "100.00");
        jdbc.update("UPDATE sales.ticket SET payment_status = 'DEPOSIT_PAID' WHERE ticket_id = :t", Map.of("t", ticket));
        String receipt = "INSERT INTO sales.payment_receipt (ticket_id, kind, amount, recorded_by) VALUES (:t, :k, :a, :by)";
        jdbc.update(receipt, Map.of("t", ticket, "k", "DEPOSIT", "a", new BigDecimal("321.00"), "by", employeeId));
        jdbc.update("""
            WITH round AS (INSERT INTO sales.delivery_request (ticket_id, round_no, status) VALUES (:t, 1, 'INVOICED')
                           RETURNING delivery_request_id)
            INSERT INTO sales.remaining_invoice (ticket_id, status, base_number, doc_number, version, doc_date,
                customer_name, items_total, deposit_deduction, net_amount, vat_amount, grand_total, issued_at,
                delivery_request_id)
            SELECT :t, 'SUPERSEDED', 'IV-DEMO-R', 'IV-DEMO-R-1', 1, CURRENT_DATE, 'ลูกค้าตัวอย่าง', 1000, 300, 100, 7, 107,
                   now(), delivery_request_id FROM round
            """, Map.of("t", ticket));
        jdbc.update(receipt, Map.of("t", ticket, "k", "BALANCE", "a", new BigDecimal("107.00"), "by", employeeId));

        assertThat(remainingInvoices.createDraft(ticket, null, owner).depositDeduction()).isEqualByComparingTo("300.00");
    }

    private static DepositNoticeDraftRequest createBody(List<DepositNoticeItemRequest> items) {
        return new DepositNoticeDraftRequest(null, null, null, null, null, null, null, items);
    }

    // ── "manage all sales documents" grant (Ploy 2026-11-18): MANAGE_ALL_SALES_DOCUMENTS ──
    // A holder acts as the OWNER of every deal's deposit notice / remaining invoice. The flag is set with SQL, so
    // before V227 exists these error on the missing column (not on an assertion); the non-holder pin is green today.

    @Test
    void grant_salesHolder_createsAndIssuesARemainingInvoice_onSomeoneElsesDeal() {
        long ticket = deal("NOT_REQUIRED");
        long q = quotation(ticket, "PRICING_REQUEST", "ACCEPTED", "1000.00");
        line(q, 1, "กระเบื้อง A", "10", "100.00");
        UserPrincipal holder = holder("sales");

        var draft = remainingInvoices.createDraft(ticket, null, holder);

        assertThat(remainingInvoices.list(ticket, holder)).hasSize(1);
        assertThat(remainingInvoices.issue(draft.id(), holder).status()).isEqualTo("ISSUED");
        assertThat(createdBy(ticket)).isEqualTo(employeeId);
    }

    /** Pin (green today, must stay green): the grant is per-employee, a plain rep on someone else's deal is refused. */
    @Test
    void grant_nonHolderSales_isStillRefused403_onSomeoneElsesDeal() {
        long ticket = deal("REQUIRED");
        long q = quotation(ticket, "PRICING_REQUEST", "ACCEPTED", "1000.00");
        line(q, 1, "กระเบื้อง A", "10", "100.00");
        UserPrincipal plainRep = employeePrincipal("RI0-PLAIN", "sales", false);

        assertThatThrownBy(() -> depositNotices.createDraft(ticket, createBody(null), plainRep))
            .isInstanceOfSatisfying(ApiException.class, e -> assertThat(e.getStatus()).isEqualTo(HttpStatus.FORBIDDEN));
        assertThatThrownBy(() -> depositNotices.listByTicket(ticket, plainRep))
            .isInstanceOfSatisfying(ApiException.class, e -> assertThat(e.getStatus()).isEqualTo(HttpStatus.FORBIDDEN));
    }

    private long createdBy(long ticket) {
        return jdbc.queryForObject("SELECT created_by FROM sales.ticket WHERE ticket_id = :t", Map.of("t", ticket), Long.class);
    }

    private UserPrincipal holder(String role) {
        return employeePrincipal("RI0-H-" + role.substring(0, 5), role, true);
    }

    private UserPrincipal employeePrincipal(String code, String role, boolean manageAllSalesDocuments) {
        long id = jdbc.queryForObject("""
            INSERT INTO hr.employee (employee_code, first_name_th, last_name_th)
            VALUES (:c, 'ทดสอบ', 'สิทธิ์') RETURNING employee_id""", Map.of("c", code), Long.class);
        if (manageAllSalesDocuments) {
            jdbc.update("INSERT INTO hr.employee_grant (employee_id, capability) SELECT employee_id, 'MANAGE_ALL_SALES_DOCUMENTS' FROM hr.employee WHERE employee_id = :id ON CONFLICT (employee_id, capability) WHERE revoked_at IS NULL DO NOTHING",
                Map.of("id", id));
        }
        return new UserPrincipal(id, code + "@glr.co.th", code, role, id, true, LocalDate.of(2020, 1, 1), false, null, false);
    }

    // Owner rule 2026-12-30: an English job carries no VAT on the balance after a deposit notice either. A notice
    // already issued with 7% keeps its own figures; the balance deducts all it charged, so the job owes the quotation.
    @Test
    void englishJobWithADepositNotice_billsTheBalanceWithoutVat_andAStoredSevenPercentNoticeStillAddsUp() {
        record Case(String language, String status, boolean noticeStoredAtSeven, String deduction, String vat,
                    String balance, String owed) {}
        for (Case c : List.of(new Case("EN", "APPROVED", false, "3000.00", "0.00", "7000.00", "10000.00"),
                new Case("EN", "APPROVED", true, "3210.00", "0.00", "6790.00", "10000.00"),
                new Case("EN", "SENT", true, "3210.00", "0.00", "6790.00", "10000.00"),
                new Case("TH", "APPROVED", false, "3000.00", "490.00", "7490.00", "10700.00"))) {
            long ticket = deal("REQUIRED");
            long q = quotation(ticket, "DEAL_DIRECT", c.status(), "10000.00");
            jdbc.update("UPDATE sales.quotation SET document_language = :l WHERE quotation_id = :q",
                Map.of("l", c.language(), "q", q));
            line(q, 1, "Tile A", "1", "10000.00");
            if ("APPROVED".equals(c.status())) {
                jdbc.update("""
                    INSERT INTO sales.ticket_event (ticket_id, actor_id, actor_name, kind, related_document_type, related_document_id)
                    VALUES (:t, :by, 'ทดสอบ', 'DEAL_PROMOTED_FROM_QUOTATION', 'QUOTATION', :q)""",
                    Map.of("t", ticket, "by", employeeId, "q", q));
            }
            var items = List.of(new DepositNoticeItemRequest(1, "Tile A", BigDecimal.ONE, "PIECE",
                new BigDecimal("10000.00"), null, new BigDecimal("10000.00"), null));
            long notice = new DepositNoticeRepository(jdbc).createDraft(ticket, new DepositNoticeDraftRequest(
                "Test Co.", null, null, null, "PO-TEST", new BigDecimal("0.30"), null, items), items, "Sales");
            jdbc.update("UPDATE sales.deposit_notice SET status = 'ISSUED' WHERE deposit_notice_id = :id",
                Map.of("id", notice));
            if (c.noticeStoredAtSeven()) {
                jdbc.update("""
                    UPDATE sales.deposit_notice SET vat_percent = 0.07, vat_amount = 210.00, total_payable = 3210.00
                     WHERE deposit_notice_id = :id""", Map.of("id", notice));
            }

            jdbc.update("UPDATE sales.ticket SET payment_status = 'DEPOSIT_PAID' WHERE ticket_id = :t", Map.of("t", ticket));

            var issued = remainingInvoices.issue(remainingInvoices.createDraft(ticket, null, owner).id(), owner);

            assertThat(issued.depositDeduction()).as(c.toString()).isEqualByComparingTo(c.deduction());
            assertThat(issued.vatAmount()).as(c.toString()).isEqualByComparingTo(c.vat());
            assertThat(issued.grandTotal()).as(c.toString()).isEqualByComparingTo(c.balance());
            assertThat(tickets.payableAmount(ticket)).as(c.toString()).isEqualByComparingTo(c.owed());

            if ("EN".equals(c.language())) {
                // The stored figures alone say VAT free: a Thai quotation accepted later changes nothing.
                jdbc.update("UPDATE sales.remaining_invoice SET customer_quotation_id = NULL WHERE id = :id",
                    Map.of("id", issued.id()));
                quotation(ticket, "DEAL_DIRECT", "ACCEPTED", "10000.00");
                assertThat(tickets.payableAmount(ticket)).as(c.toString()).isEqualByComparingTo(c.owed());
            }
        }
    }

    // A draft saved at 7% (before the job's quotation was known to be English) goes out at the rate that applies at issue.
    @Test
    void issuingADraftStoredWithAnotherVatRate_recalculatesIt_keepingATypedTotal() {
        for (boolean typed : new boolean[] {false, true}) {
            long ticket = deal("REQUIRED");
            long q = quotation(ticket, "DEAL_DIRECT", "APPROVED", "10000.00");
            jdbc.update("UPDATE sales.quotation SET document_language = 'EN' WHERE quotation_id = :q", Map.of("q", q));
            var items = List.of(new DepositNoticeItemRequest(1, "Tile A", BigDecimal.ONE, "PIECE",
                new BigDecimal("10000.00"), null, new BigDecimal("10000.00"), null));
            long notice = new DepositNoticeRepository(jdbc).createDraft(ticket, new DepositNoticeDraftRequest(
                "Test Co.", null, null, null, "QT-RI0-" + seq, new BigDecimal("0.30"), null, items), items, "Sales");
            jdbc.update("""
                UPDATE sales.deposit_notice SET vat_percent = 0.07, vat_amount = 210.00, total_payable = 3210.00,
                       deposit_amount = 3000.00, typed_total = CASE WHEN :typed THEN 3210.00 END
                 WHERE deposit_notice_id = :id""", Map.of("id", notice, "typed", typed));

            var issued = depositNotices.issue(notice, owner);

            assertThat(issued.vatPercent()).isEqualByComparingTo("0");
            assertThat(issued.vatAmount()).isEqualByComparingTo("0");
            assertThat(issued.depositAmount()).isEqualByComparingTo(typed ? "3210.00" : "3000.00");
            assertThat(issued.totalPayable()).isEqualByComparingTo(typed ? "3210.00" : "3000.00");
            assertThat(issued.depositPercent()).isEqualByComparingTo(typed ? "0.3210" : "0.30");
        }
    }

    // ── fixtures ─────────────────────────────────────────────────────────────────────────

    private long deal(String depositPolicy) {
        return jdbc.queryForObject("""
            INSERT INTO sales.ticket (code, title, created_by, customer_name, status, payment_status, deposit_policy, sales_stage)
            VALUES (:code, 'ri0', :by, 'บริษัท ทดสอบ จำกัด', 'quotation_issued', :ps, :policy, 'ORDER_RECEIVED')
            RETURNING ticket_id
            """, new MapSqlParameterSource().addValue("code", "RI0-" + (++seq)).addValue("by", employeeId)
                .addValue("ps", "REQUIRED".equals(depositPolicy) ? "CUSTOMER_CONFIRMED" : "CUSTOMER_CONFIRMED")
                .addValue("policy", depositPolicy), Long.class);
    }

    private long quotation(long ticket, String origin, String docStatus, String totalAmount) {
        return jdbc.queryForObject("""
            INSERT INTO sales.quotation (ticket_id, number, issued_by, origin, doc_status, quotation_version, total_amount)
            VALUES (:t, :n, :by, :o, :s, :v, :total) RETURNING quotation_id
            """, new MapSqlParameterSource().addValue("t", ticket).addValue("n", "QT-RI0-" + (++seq))
                .addValue("by", employeeId).addValue("o", origin).addValue("s", docStatus).addValue("v", seq)
                .addValue("total", totalAmount == null ? null : new BigDecimal(totalAmount)), Long.class);
    }

    private void line(long quotation, int seq, String description, String qty, String unitPrice) {
        BigDecimal amount = new BigDecimal(qty).multiply(new BigDecimal(unitPrice));
        line(quotation, seq, description, qty, unitPrice, amount.toPlainString(), "TILE");
    }

    /** {@code amount} is the STORED line amount (it may differ from qty x price rounded). */
    private void line(long quotation, int seq, String description, String qty, String unitPrice, String amount,
                      String lineType) {
        BigDecimal price = new BigDecimal(unitPrice);
        jdbc.update("""
            INSERT INTO sales.quotation_item (quotation_id, seq, description, qty, raw_unit, unit_price, sales_discount,
                                               final_unit_price, amount, line_type)
            VALUES (:q, :seq, :d, :qty, 'แผ่น', :p, 0, :p, :amt, :lt)
            """, new MapSqlParameterSource().addValue("q", quotation).addValue("seq", seq).addValue("d", description)
                .addValue("qty", new BigDecimal(qty)).addValue("p", price).addValue("amt", new BigDecimal(amount))
                .addValue("lt", lineType));
    }
}
