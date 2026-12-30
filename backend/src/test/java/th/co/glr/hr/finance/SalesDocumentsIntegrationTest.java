package th.co.glr.hr.finance;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.math.BigDecimal;
import java.io.ByteArrayInputStream;
import java.time.LocalDate;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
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
        docs = new SalesDocumentsService(new SalesDocumentsRepository(jdbc, tickets, new th.co.glr.hr.ticket.QuietRule(jdbc, th.co.glr.hr.ticket.QuietRule.DEFAULT_QUIET_DAYS)), new EmployeeAuthRepository(jdbc));
    }

    @Test
    void onlyAccountCeoAndManageAllHoldersRead() {
        for (var denied : new th.co.glr.hr.auth.UserPrincipal[] {salesRep, importUser, employeeUser, hrUser}) {
            assertThatThrownBy(() -> docs.money(null, null, null, null, null, denied))
                .isInstanceOfSatisfying(ApiException.class, e -> assertThat(e.getStatus().value()).isEqualTo(403));
            assertThatThrownBy(() -> docs.taxInvoices(null, null, null, denied))
                .isInstanceOfSatisfying(ApiException.class, e -> assertThat(e.getStatus().value()).isEqualTo(403));
        }
        docs.money(null, null, null, null, null, accountUser);
        // the grant works for a sales person (Sales Support), never for another role
        jdbc.update("INSERT INTO hr.employee_grant (employee_id, capability) SELECT employee_id, 'MANAGE_ALL_SALES_DOCUMENTS' FROM hr.employee WHERE employee_id = :id ON CONFLICT (employee_id, capability) WHERE revoked_at IS NULL DO NOTHING",
            new MapSqlParameterSource("id", salesRep.id()));
        assertThat(docs.taxInvoices(null, null, null, salesRep).rows()).isNotNull();
        // ...and opens a job's Express documents from the received tab (the finance read, read only)
        assertThat(service.get(createTicket("PROCUREMENT"), salesRep)).isNotNull();
        jdbc.update("INSERT INTO hr.employee_grant (employee_id, capability) SELECT employee_id, 'MANAGE_ALL_SALES_DOCUMENTS' FROM hr.employee WHERE employee_id = :id ON CONFLICT (employee_id, capability) WHERE revoked_at IS NULL DO NOTHING",
            new MapSqlParameterSource("id", importUser.id()));
        assertThatThrownBy(() -> docs.money(null, null, null, null, null, importUser))
            .isInstanceOfSatisfying(ApiException.class, e -> assertThat(e.getStatus().value()).isEqualTo(403));
    }

    @Test
    void moneyReceiptsAreOneRowPerIncomingReceipt_completeWithANumberOrTheTick() throws Exception {
        long deal = createTicket("PROCUREMENT");
        insertPayment(deal, "DEPOSIT", new BigDecimal("500.00"));
        insertPayment(deal, "ADJUSTMENT", new BigDecimal("100.00"));
        var rows = docs.money(null, null, null, null, null, accountUser).rows();
        assertThat(rows).hasSize(1);
        var row = rows.get(0);
        assertThat(row.receiptKind()).isEqualTo("DEPOSIT");
        assertThat(row.amount()).isEqualByComparingTo("500.00");
        assertThat(row.docCode()).isEqualTo("FIN-" + deal + "-DEPOSIT");
        assertThat(row.status()).isEqualTo("AWAITING_NUMBER");
        assertThat(row.docType()).isEqualTo("QT");
        assertThat(row.quotationId()).isNull(); // no answered quotation on this job, so nothing to open
        // the tick completes it, with who and when
        jdbc.update("UPDATE sales.payment_receipt SET express_done_at = now(), express_done_by = :e WHERE receipt_id = :r",
            new MapSqlParameterSource().addValue("e", accountUser.id()).addValue("r", row.receiptId()));
        var ticked = docs.money(null, null, null, null, null, accountUser);
        assertThat(ticked.rows().get(0).status()).isEqualTo("COMPLETE");
        assertThat(ticked.rows().get(0).expressDoneByName()).isNotBlank();
        assertThat(ticked.counts().complete()).isEqualTo(1);
        // untick, issue a notice: still waiting, and the row carries the notice a number can be typed on
        jdbc.update("UPDATE sales.payment_receipt SET express_done_at = NULL, express_done_by = NULL WHERE receipt_id = :r",
            new MapSqlParameterSource("r", row.receiptId()));
        long noticeId = jdbc.queryForObject("""
            INSERT INTO sales.deposit_notice (ticket_id, version, status, customer_name, deposit_percent, subtotal, deposit_amount,
                vat_percent, vat_amount, total_payable)
            VALUES (:t, 1, 'ISSUED', 'บริษัท ตัวอย่าง จำกัด', 0.3, 1000.00, 300.00, 0.07, 21.00, 321.00)
            RETURNING deposit_notice_id
            """, new MapSqlParameterSource("t", deal), Long.class);
        var waiting = docs.money(null, null, null, null, "AWAITING_NUMBER", accountUser).rows();
        assertThat(waiting).hasSize(1);
        assertThat(waiting.get(0).noticeKind()).isEqualTo("deposit");
        assertThat(waiting.get(0).noticeId()).isEqualTo(noticeId);
        jdbc.update("UPDATE sales.deposit_notice SET ai_number = 'AI2699777', ai_date = DATE '2026-12-08' WHERE deposit_notice_id = :n",
            new MapSqlParameterSource("n", noticeId));
        assertThat(docs.money(null, null, null, null, "AWAITING_NUMBER", accountUser).rows()).isEmpty();
        // an issued AI whose money is already in is not an "unpaid" line: the receipt row alone carries it
        var numbered = docs.money(null, null, "AI2699777", null, null, accountUser).rows();
        assertThat(numbered).hasSize(1);
        assertThat(numbered.get(0).docType()).isEqualTo("AI");
        assertThat(numbered.get(0).docNumber()).isEqualTo("AI2699777");
        assertThat(numbered.get(0).status()).isEqualTo("COMPLETE");
        assertThat(numbered.get(0).expressDoneAt()).isNull();
        // the export: header row, one line per listed row, a numbered COMPLETE receipt is marked done in Express
        try (var wb = new XSSFWorkbook(new ByteArrayInputStream(docs.moneyExport(null, null, "AI2699777", null, null, accountUser)))) {
            var sheet = wb.getSheetAt(0);
            var head = sheet.getRow(0);
            assertThat(head.getPhysicalNumberOfCells()).isEqualTo(8);
            assertThat(head.getCell(0).getStringCellValue()).isEqualTo("วันที่รับเงิน/ครบกำหนด");
            assertThat(head.getCell(7).getStringCellValue()).isEqualTo("ทำใน Express แล้ว");
            assertThat(sheet.getLastRowNum()).isEqualTo(numbered.size());
            assertThat(sheet.getRow(1).getCell(7).getStringCellValue()).isEqualTo("ใช่");
        }
        assertThat(docs.money(null, null, "ลูกค้าทดสอบ", null, null, accountUser).rows()).hasSize(1);
        assertThat(docs.money(null, null, "ไม่มีชื่อนี้", null, null, accountUser).rows()).isEmpty();
        assertThat(docs.money(LocalDate.now(java.time.ZoneId.of("Asia/Bangkok")).plusDays(1), null, null, null, null, accountUser).rows()).isEmpty();
        // a QT row names its quotation, id and number from one row, and says which flow made it (request #136)
        long legacyDeal = createTicket("PROCUREMENT");
        long legacyQt = insertAcceptedQuotation(legacyDeal, "QD69-L001", new BigDecimal("1000.00"));
        long directDeal = createTicket("PROCUREMENT");
        long directQt = insertAcceptedQuotation(directDeal, "QD69-D001", new BigDecimal("1000.00"));
        jdbc.update("UPDATE sales.quotation SET origin = 'DEAL_DIRECT' WHERE quotation_id = :q", new MapSqlParameterSource("q", directQt));
        insertPayment(legacyDeal, "DEPOSIT", new BigDecimal("100.00"));
        insertPayment(directDeal, "DEPOSIT", new BigDecimal("100.00"));
        var byDeal = docs.money(null, null, null, null, null, accountUser).rows().stream()
            .collect(java.util.stream.Collectors.toMap(r -> r.ticketId(), r -> r));
        assertThat(byDeal.get(legacyDeal)).extracting("quotationId", "quotationLegacy", "docNumber").containsExactly(legacyQt, true, "QD69-L001");
        assertThat(byDeal.get(directDeal)).extracting("quotationId", "quotationLegacy", "docNumber").containsExactly(directQt, false, "QD69-D001");
        assertThat(byDeal.get(deal).quotationLegacy()).isNull();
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
        assertThat(rows).allMatch(r -> r.ownerId() != null && r.ownerId() == salesRepId); // the deal owner, for the rep picker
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

    @Test
    void moneyListJoinsReceiptsAndUnpaidDocuments_depositAiNeverHasADueDate() {
        long a = createTicket("PROCUREMENT"); // deposit received, no AI yet
        insertPayment(a, "DEPOSIT", new BigDecimal("500.00"));
        long b = createTicket("PROCUREMENT"); // deposit AI recorded, money not in; an IV with no payment term; an IR
        jdbc.update("""
            INSERT INTO sales.deposit_notice (ticket_id, version, status, customer_name, deposit_percent, subtotal, deposit_amount,
                vat_percent, vat_amount, total_payable, ai_number, ai_date)
            VALUES (:t, 1, 'ISSUED', 'บริษัท ตัวอย่าง จำกัด', 0.3, 1000.00, 300.00, 0.07, 21.00, 321.00, 'AI2699901', DATE '2026-12-08')
            """, new MapSqlParameterSource("t", b));
        invoice(b, 1, "IV2699001", "BILLING");
        jdbc.update("UPDATE sales.ticket SET status = 'submitted' WHERE ticket_id = :t", new MapSqlParameterSource("t", b)); // fixtures start as draft, which the money list leaves out
        long factory = jdbc.queryForObject("INSERT INTO price_catalog.factories (name, country, default_currency) VALUES ('F' || :t, 'IT', 'EUR') RETURNING factory_id",
            new MapSqlParameterSource("t", b), Long.class);
        jdbc.update("""
            INSERT INTO sales.import_request (ticket_id, factory_id, brand, factory_name, version, status, doc_number, issue_date, first_issued_date, import_step)
            VALUES (:t, :f, 'B', 'F', 1, 'ISSUED', 'IR2699001', CURRENT_DATE, CURRENT_DATE, 'CONTACTED')
            """, new MapSqlParameterSource().addValue("t", b).addValue("f", factory));

        var money = docs.money(null, null, null, null, null, accountUser);
        assertThat(money.counts().all()).isEqualTo(3);
        assertThat(money.counts().awaitingNumber()).isEqualTo(1);
        assertThat(money.counts().awaitingMoney()).isEqualTo(2);
        assertThat(money.counts().noDueDate()).isEqualTo(2);
        assertThat(money.counts().overdue()).isZero();
        assertThat(money.counts().todayCount()).isEqualTo(1);
        assertThat(money.counts().todayTotal()).isEqualByComparingTo("500.00");
        assertThat(money.rows().get(0).rowType()).isEqualTo("RECEIPT"); // awaiting a number comes first
        assertThat(money.rows().get(0).status()).isEqualTo("AWAITING_NUMBER");
        var ai = money.rows().stream().filter(r -> "AI".equals(r.docType())).findFirst().orElseThrow();
        assertThat(ai.status()).isEqualTo("AWAITING_MONEY");
        assertThat(ai.dueDate()).isNull();
        assertThat(ai.overdue()).isFalse();
        assertThat(ai.irNumber()).isEqualTo("IR2699001");
        assertThat(ai.irCount()).isEqualTo(1);
        assertThat(ai.noticeKind()).isEqualTo("deposit");
        assertThat(money.rows().stream().filter(r -> "IV".equals(r.docType())).findFirst().orElseThrow().noticeKind()).isNull();
        // q finds the job by its IR number; the status filter narrows rows but not counts
        assertThat(docs.money(null, null, "ir2699001", null, null, accountUser).rows()).hasSize(2);
        var onlyIv = docs.money(null, null, null, "IV", "AWAITING_MONEY", accountUser);
        assertThat(onlyIv.rows()).extracting(r -> r.docNumber()).containsExactly("IV2699001");
        assertThat(onlyIv.counts().all()).isEqualTo(1);
        // a number on the receipt's deposit AI completes it
        jdbc.update("""
            INSERT INTO sales.deposit_notice (ticket_id, version, status, customer_name, deposit_percent, subtotal, deposit_amount,
                vat_percent, vat_amount, total_payable, ai_number, ai_date)
            VALUES (:t, 1, 'ISSUED', 'บริษัท ตัวอย่าง จำกัด', 0.3, 1000.00, 300.00, 0.07, 21.00, 321.00, 'AI2699902', DATE '2026-12-09')
            """, new MapSqlParameterSource("t", a));
        var done = docs.money(null, null, "AI2699902", null, null, accountUser).rows().stream()
            .filter(r -> "RECEIPT".equals(r.rowType())).findFirst().orElseThrow();
        assertThat(done.status()).isEqualTo("COMPLETE");
        assertThat(done.docNumber()).isEqualTo("AI2699902");
        // an unpaid IV on a draft job, or on a fully paid job, has no money to chase: off the money list, still on the ใบกำกับภาษี tab
        long draft = createTicket("PROCUREMENT");
        invoice(draft, 1, "IV2699101", "BILLING");
        long paid = createTicket("PROCUREMENT");
        invoice(paid, 1, "IV2699102", "BILLING");
        jdbc.update("UPDATE sales.ticket SET status = 'submitted', payment_status = 'FULLY_PAID' WHERE ticket_id = :t", new MapSqlParameterSource("t", paid));
        var after = docs.money(null, null, null, null, null, accountUser);
        assertThat(after.rows()).extracting(r -> r.docNumber()).doesNotContain("IV2699101", "IV2699102");
        assertThat(after.counts().awaitingMoney()).isEqualTo(2);
        assertThat(docs.taxInvoices(null, null, "iv26991", accountUser).rows()).extracting(r -> r.number())
            .containsExactlyInAnyOrder("IV2699101", "IV2699102");
        // a BALANCE receipt that reached the job only through a CONFIRMED slip of the round's invoice shows that IV number and is COMPLETE
        long viaSlip = createTicket("PROCUREMENT");
        invoice(viaSlip, 1, "IV2699201", "PAID");
        slipFor(viaSlip, "IV2699201", "CONFIRMED");
        insertPayment(viaSlip, "BALANCE", new BigDecimal("48150.00"));
        jdbc.update("""
            UPDATE sales.payment_slip SET receipt_id = (SELECT receipt_id FROM sales.payment_receipt WHERE ticket_id = :t AND kind = 'BALANCE')
             WHERE ticket_id = :t
            """, new MapSqlParameterSource("t", viaSlip));
        var slipRow = docs.money(null, null, "IV2699201", null, null, accountUser).rows().stream()
            .filter(r -> "RECEIPT".equals(r.rowType())).findFirst().orElseThrow();
        assertThat(slipRow.docType()).isEqualTo("IV");
        assertThat(slipRow.docNumber()).isEqualTo("IV2699201");
        assertThat(slipRow.status()).isEqualTo("COMPLETE");
        assertThatThrownBy(() -> docs.money(null, null, null, "XX", null, accountUser))
            .isInstanceOfSatisfying(ApiException.class, e -> assertThat(e.getStatus().value()).isEqualTo(400));
        assertThat(docs.moneyExport(null, null, null, null, null, accountUser)).isNotEmpty();
    }

    /** Spec 0037 (#165): a payment with no notice and no tax invoice holds the AI number itself. */
    @Test
    void aPaymentWithNoNoticeHoldsItsOwnAiNumber_noticeAndInvoiceTakePrecedence() {
        var ai = new th.co.glr.hr.deposit.NoticeAiService(jdbc, new EmployeeAuthRepository(jdbc), tickets, depositNotices, remainingInvoices);
        long deal = createTicket("PROCUREMENT");
        long other = createTicket("PROCUREMENT");
        insertPayment(deal, "DEPOSIT", new BigDecimal("500.00"));
        insertPayment(other, "BALANCE", new BigDecimal("700.00"));
        long receipt = receiptId(deal);
        long otherReceipt = receiptId(other);
        long file = attach(deal, "ai.pdf", "AI_DOCUMENT");
        var request = new th.co.glr.hr.deposit.NoticeAiRequest(" AI2699032 ", LocalDate.of(2026, 12, 30), file);

        assertThatThrownBy(() -> ai.setReceiptAi(receipt, request, salesRep))
            .isInstanceOfSatisfying(ApiException.class, e -> assertThat(e.getStatus().value()).isEqualTo(403));
        var saved = ai.setReceiptAi(receipt, request, accountUser);
        assertThat(saved.doc().aiNumber()).isEqualTo("AI2699032");
        assertThat(saved.doc().aiOpen()).isTrue();
        assertThat(saved.otherJobs()).isEmpty();
        var row = docs.money(null, null, "AI2699032", "AI", null, accountUser).rows().get(0);
        assertThat(row).extracting("status", "docNumber", "noticeKind", "noticeId", "aiAttachmentId")
            .containsExactly("COMPLETE", "AI2699032", "receipt", null, file);
        assertThat(tickets.countSummaries(null, null, null, "ceo", "AI2699032")).isEqualTo(1);
        assertThat(attachments.backsNoticeAi(file)).isTrue();
        var path = new th.co.glr.hr.ticket.JobPathRepository(jdbc);
        assertThat(path.load(deal).orElseThrow().depositExpressAt()).isNotNull();

        // the same number on another job warns, both ways
        var again = new th.co.glr.hr.deposit.NoticeAiRequest("AI2699032", LocalDate.of(2026, 12, 30), null);
        assertThat(ai.setReceiptAi(otherReceipt, again, accountUser).otherJobs()).extracting(j -> j.ticketId()).containsExactly(deal);
        assertThat(ai.setReceiptAi(receipt, request, accountUser).otherJobs()).extracting(j -> j.ticketId()).containsExactly(other);

        // a later notice with no number leaves the payment's own, still editable; after clearing, a first number is refused by name
        long notice = jdbc.queryForObject("""
            INSERT INTO sales.deposit_notice (ticket_id, version, status, doc_number, customer_name, deposit_percent, subtotal, deposit_amount,
                vat_percent, vat_amount, total_payable)
            VALUES (:t, 1, 'ISSUED', 'GLRD69990', 'บริษัท ตัวอย่าง จำกัด', 0.3, 1000.00, 300.00, 0.07, 21.00, 321.00)
            RETURNING deposit_notice_id
            """, new MapSqlParameterSource("t", deal), Long.class);
        assertThat(docs.money(null, null, "AI2699032", null, null, accountUser).rows()).hasSize(2);
        var edit = new th.co.glr.hr.deposit.NoticeAiRequest("AI2699033", LocalDate.of(2026, 12, 30), file);
        assertThat(ai.setReceiptAi(receipt, edit, accountUser).doc().aiNumber()).isEqualTo("AI2699033");
        // the notice's number wins over the payment's, which stays stored
        jdbc.update("UPDATE sales.deposit_notice SET ai_number = 'AI2699500', ai_date = DATE '2026-12-30' WHERE deposit_notice_id = :n",
            new MapSqlParameterSource("n", notice));
        var won = docs.money(null, null, "AI2699500", null, null, accountUser).rows().get(0);
        assertThat(won).extracting("noticeKind", "aiAttachmentId").containsExactly("deposit", null);
        assertThat(tickets.findReceiptsByTicket(deal).get(0)).extracting("aiNumber", "aiSuperseded").containsExactly("AI2699033", true);
        var cleared = ai.setReceiptAi(receipt, new th.co.glr.hr.deposit.NoticeAiRequest("", null, null), accountUser);
        assertThat(cleared.doc().aiNumber()).isNull();
        assertThat(attachments.backsNoticeAi(file)).isFalse();
        assertThatThrownBy(() -> ai.setReceiptAi(receipt, request, accountUser))
            .isInstanceOfSatisfying(ApiException.class, e -> assertThat(e.getStatus().value()).isEqualTo(409))
            .hasMessageContaining("GLRD69990");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM sales.notice_ai_event WHERE notice_kind = 'RECEIPT' AND notice_id = :r",
            new MapSqlParameterSource("r", receipt), Integer.class)).isEqualTo(4);

        // a tax invoice wins over everything
        invoice(other, 1, "IV2699777", null);
        jdbc.update("UPDATE sales.delivery_request SET receipt_id = :r WHERE invoice_number = 'IV2699777'", new MapSqlParameterSource("r", otherReceipt));
        assertThat(docs.money(null, null, "IV2699777", null, null, accountUser).rows())
            .filteredOn(r -> "RECEIPT".equals(r.rowType())).extracting(r -> r.docType()).containsExactly("IV");
        ai.setReceiptAi(otherReceipt, new th.co.glr.hr.deposit.NoticeAiRequest("", null, null), accountUser);
        assertThatThrownBy(() -> ai.setReceiptAi(otherReceipt, again, accountUser))
            .isInstanceOfSatisfying(ApiException.class, e -> assertThat(e.getStatus().value()).isEqualTo(409))
            .hasMessageContaining("IV2699777");

        // a reversed payment is not found
        jdbc.update("""
            UPDATE sales.payment_receipt_all SET reversed_at = now(), reversed_by = :by, reversal_reason = 'WRONG_AMOUNT'
             WHERE receipt_id = :r
            """, new MapSqlParameterSource().addValue("r", receipt).addValue("by", accountUser.id()));
        assertThatThrownBy(() -> ai.setReceiptAi(receipt, request, accountUser))
            .isInstanceOfSatisfying(ApiException.class, e -> assertThat(e.getStatus().value()).isEqualTo(404));
    }

    private long receiptId(long ticketId) {
        return tickets.findReceiptsByTicket(ticketId).get(0).receiptId();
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
            salesRepId, invoiceNumber, null, null);
        jdbc.update("UPDATE sales.payment_slip SET status = :s, return_reason = CASE WHEN :s = 'RETURNED' THEN 'ยอดไม่ตรง' END WHERE slip_id = :id",
            new MapSqlParameterSource().addValue("s", status).addValue("id", slip));
    }
}
