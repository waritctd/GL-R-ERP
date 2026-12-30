package th.co.glr.hr.finance;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockMultipartFile;
import th.co.glr.hr.attachment.FileStorageService;
import th.co.glr.hr.audit.AuditLogRepository;
import th.co.glr.hr.audit.AuditService;
import th.co.glr.hr.auth.EmployeeAuthRepository;
import th.co.glr.hr.auth.UserPrincipal;
import th.co.glr.hr.common.ApiException;
import th.co.glr.hr.employee.EmployeeCodeGenerator;
import th.co.glr.hr.employee.EmployeeReferenceRepository;
import th.co.glr.hr.employee.EmployeeRepository;
import th.co.glr.hr.notification.NotificationRepository;
import th.co.glr.hr.notification.SalesNotificationMailer;
import th.co.glr.hr.paymentslip.PaymentSlipDto;
import th.co.glr.hr.paymentslip.PaymentSlipRepository;
import th.co.glr.hr.paymentslip.PaymentSlipService;
import th.co.glr.hr.ticket.RecordPaymentRequest;

/** Spec 0006: account records customer money only from a waiting slip. */
class PaymentSlipIntegrationTest extends FinanceDealTestBase {
    private PaymentSlipService slips;
    private PaymentSlipRepository repository;
    private UserPrincipal otherRep;

    @BeforeEach
    void wireSlips() {
        repository = new PaymentSlipRepository(jdbc);
        var customers = new th.co.glr.hr.customer.CustomerRepository(jdbc);
        var notices = new th.co.glr.hr.deposit.DepositNoticeService(depositNotices, tickets,
            new NotificationRepository(jdbc, SalesNotificationMailer.NO_OP), new th.co.glr.hr.deposit.DepositNoticePdfRenderer(),
            customers, new th.co.glr.hr.customerquotation.CustomerQuotationRepository(jdbc),
            th.co.glr.hr.support.DocumentBundles.noDownload(jdbc), new th.co.glr.hr.deposit.RemainingInvoiceRepository(jdbc));
        slips = new PaymentSlipService(repository, tickets, notices,
            new th.co.glr.hr.deliveryrequest.DeliveryRequestRepository(jdbc), customers, attachments,
            new FileStorageService("/tmp/glr-payment-slip-test-uploads"),
            new NotificationRepository(jdbc, SalesNotificationMailer.NO_OP), new EmployeeAuthRepository(jdbc),
            new AuditService(new AuditLogRepository(jdbc), new com.fasterxml.jackson.databind.ObjectMapper()));
        otherRep = principal(createEmployee(
            new EmployeeRepository(jdbc, new EmployeeReferenceRepository(jdbc), new EmployeeCodeGenerator(jdbc)),
            "พนักงานขายอีกคน ทดสอบ", "fin-sales2@glr.co.th"), "sales");
    }

    private PaymentSlipDto send(long ticketId, String amount, UserPrincipal actor) {
        return send(ticketId, amount, null, actor);
    }

    private PaymentSlipDto send(long ticketId, String amount, String invoiceNumber, UserPrincipal actor) {
        return slips.submit(ticketId, new MockMultipartFile("file", "slip.jpg", "image/jpeg", new byte[] {1}),
            new BigDecimal(amount), LocalDate.of(2026, 1, 5), null, invoiceNumber,
            new PaymentSlipService.Kind("BALANCE", null, null, null, null, null), actor);
    }

    private PaymentSlipDto sendKind(long ticketId, String moneyKind, Long customerId, String source, String address,
                                    String branch, UserPrincipal actor) {
        return slips.submit(ticketId, new MockMultipartFile("file", "slip.jpg", "image/jpeg", new byte[] {1}),
            BigDecimal.TEN, LocalDate.of(2026, 1, 5), null, null,
            new PaymentSlipService.Kind(moneyKind, customerId, source, address, branch, null), actor);
    }

    /** Spec 0038 (#167). */
    @Test
    void aDepositSlipNamesWhoTheAiIsFor_keepsItsOwnCopy_andNeverOverwritesAnAddress() {
        long deal = createS15Deal("DEPOSIT_PAID");
        long customerId = new th.co.glr.hr.customer.CustomerRepository(jdbc)
            .create("บริษัท ตัวอย่าง ในงาน จำกัด", null, null, "สำนักงานใหญ่", null).id();
        jdbc.update("UPDATE sales.ticket SET customer_id = :c WHERE ticket_id = :t", Map.of("c", customerId, "t", deal));
        long stranger = new th.co.glr.hr.customer.CustomerRepository(jdbc)
            .create("บริษัท ตัวอย่าง นอกงาน จำกัด", null, "1 ถนนตัวอย่าง", "สำนักงานใหญ่", null).id();

        assertStatus(400, () -> sendKind(deal, null, null, null, null, null, salesRep));
        assertStatus(400, () -> sendKind(deal, "DEPOSIT", null, null, null, null, salesRep));
        assertStatus(400, () -> sendKind(deal, "DEPOSIT", customerId, "DEAL", null, null, salesRep));
        assertStatus(400, () -> sendKind(deal, "DEPOSIT", customerId, "NOPE", "9 ถนนตัวอย่าง", null, salesRep));
        assertStatus(400, () -> sendKind(deal, "DEPOSIT", customerId, "DEAL", "9 ถนนตัวอย่าง", "12", salesRep));
        // account does not search the customer list: only the job's names
        assertStatus(403, () -> sendKind(deal, "DEPOSIT", stranger, "LIST", null, null, accountUser));

        PaymentSlipDto slip = sendKind(deal, "DEPOSIT", customerId, "DEAL", "9 ถนนตัวอย่าง", "00001", salesRep);
        assertThat(slip.ai().address()).isEqualTo("9 ถนนตัวอย่าง");
        assertThat(slip.ai().branch()).isEqualTo("00001");
        // the record had none, so it took the typed one; a later typed address does not replace it
        PaymentSlipDto again = sendKind(deal, "DEPOSIT", customerId, "DEAL", "ที่อยู่อื่น", null, accountUser);
        assertThat(again.ai().address()).isEqualTo("9 ถนนตัวอย่าง");
        jdbc.update("UPDATE customers.customer SET address = 'ย้ายแล้ว' WHERE customer_id = :c", Map.of("c", customerId));
        assertThat(repository.find(slip.id()).orElseThrow().ai().address()).isEqualTo("9 ถนนตัวอย่าง");

        // a sent-back slip is where the next one starts
        slips.sendBack(again.id(), "ไม่ชัด", accountUser);
        slips.withdraw(slip.id(), salesRep);
        assertThat(slips.aiCustomers(deal, salesRep).returned())
            .isEqualTo(new PaymentSlipDto.AiStart("DEPOSIT", customerId, "DEAL"));

        // correction: the sender while it waits, a money recorder also once confirmed, nobody else
        long goods = send(deal, "1000", salesRep).id();
        var toDeposit = new PaymentSlipService.Kind("DEPOSIT", customerId, "DEAL", null, null, null);
        assertStatus(403, () -> slips.changeKind(goods, toDeposit, otherRep));
        assertThat(slips.changeKind(goods, toDeposit, salesRep).ai().address()).isEqualTo("ย้ายแล้ว");
        jdbc.update("UPDATE sales.payment_slip SET status = 'CONFIRMED' WHERE slip_id = :id", Map.of("id", goods));
        assertStatus(409, () -> slips.changeKind(goods, toDeposit, salesRep));
        PaymentSlipDto fixed = slips.changeKind(goods, new PaymentSlipService.Kind("BALANCE", null, null, null, null, null), accountUser);
        assertThat(fixed.moneyKind()).isEqualTo("BALANCE");
        assertThat(fixed.ai()).isNull();
        assertThat(fixed.sourceInvoiceNumber()).isNull();

        // a wrong address file is replaced, by another file or by a typed address
        long noAddress = new th.co.glr.hr.customer.CustomerRepository(jdbc)
            .create("บริษัท ตัวอย่าง แนบไฟล์ จำกัด", null, null, "สำนักงานใหญ่", null).id();
        PaymentSlipDto filed = slips.changeKind(send(deal, "500", salesRep).id(), withFile(noAddress, "a.pdf"), salesRep);
        PaymentSlipDto refiled = slips.changeKind(filed.id(), withFile(noAddress, "b.pdf"), salesRep);
        assertThat(refiled.ai().addressFileName()).isEqualTo("b.pdf");
        PaymentSlipDto typed = slips.changeKind(filed.id(),
            new PaymentSlipService.Kind("DEPOSIT", noAddress, "LIST", "3 ถนนตัวอย่าง", null, null), salesRep);
        assertThat(typed.ai().address()).isEqualTo("3 ถนนตัวอย่าง");
        assertThat(typed.ai().addressAttachmentId()).isNull();

        // an invoice slip sent back, its replacement sent as AI by mistake: corrected to IV it stands for the invoice
        jdbc.update("UPDATE sales.payment_slip SET status = 'WITHDRAWN' WHERE ticket_id = :t", Map.of("t", deal));
        jdbc.update("""
            INSERT INTO sales.delivery_request (ticket_id, round_no, invoice_number) VALUES (:t, 1, 'IV-TEST-167')
            """, Map.of("t", deal));
        long back = send(deal, "700", salesRep).id();
        jdbc.update("UPDATE sales.payment_slip SET source_invoice_number = 'IV-TEST-167', status = 'RETURNED', return_reason = 'x' "
            + "WHERE slip_id = :id", Map.of("id", back));
        PaymentSlipDto mistaken = sendKind(deal, "DEPOSIT", customerId, "DEAL", null, null, salesRep);
        assertThat(mistaken.sourceInvoiceNumber()).isNull();
        assertThat(slips.changeKind(mistaken.id(), new PaymentSlipService.Kind("BALANCE", null, null, null, null, null), salesRep)
            .sourceInvoiceNumber()).isEqualTo("IV-TEST-167");
    }

    private PaymentSlipService.Kind withFile(long customerId, String name) {
        return new PaymentSlipService.Kind("DEPOSIT", customerId, "LIST", null, null,
            new MockMultipartFile("addressFile", name, "application/pdf", new byte[] {1}));
    }

    private static RecordPaymentRequest payment(String kind, String amount, Long slipId) {
        return new RecordPaymentRequest(kind, new BigDecimal(amount), null, null, null, null, false, slipId);
    }

    @Test
    void moneyIsRecordedOnlyFromAWaitingSlipOfThatDeal_andOnlyOnce() {
        long deal = createS15Deal("DEPOSIT_PAID");
        long other = createS15Deal("DEPOSIT_PAID");
        long foreign = send(other, "1000", salesRep).id();

        assertStatus(400, () -> service.recordPayment(deal, payment("BALANCE", "1000", null), accountUser, false, null));
        assertStatus(409, () -> service.recordPayment(deal, payment("BALANCE", "1000", foreign), accountUser, false, foreign));
        assertThat(receiptCount(deal)).isZero();

        // any sales user may send, not only the deal's own rep
        long slip = send(deal, "1000", otherRep).id();
        service.recordPayment(deal, payment("BALANCE", "1000", slip), accountUser, false, slip);
        assertThat(receiptCount(deal)).isEqualTo(1);
        assertThat(repository.find(slip).orElseThrow().status()).isEqualTo("CONFIRMED");
        assertThat(repository.find(slip).orElseThrow().receiptId()).isNotNull();
        assertThat(repository.missing()).noneMatch(r -> r.ticketId() == deal);

        assertStatus(409, () -> service.recordPayment(deal, payment("BALANCE", "1000", slip), accountUser, false, slip));
        assertThat(receiptCount(deal)).isEqualTo(1);

        // Sales Support records the same way, and only from a slip
        long supportDeal = createS15Deal("DEPOSIT_PAID");
        assertStatus(400, () -> service.recordPayment(supportDeal, payment("BALANCE", "1000", null), supportRecorder, false, null));
        long supportSlip = send(supportDeal, "1000", salesRep).id();
        service.recordPayment(supportDeal, payment("BALANCE", "1000", supportSlip), supportRecorder, false, supportSlip);
        assertThat(receiptCount(supportDeal)).isEqualTo(1);
        assertThat(repository.find(supportSlip).orElseThrow().status()).isEqualTo("CONFIRMED");

        // an adjustment takes money out: no customer slip exists for it
        service.recordPayment(deal, payment("ADJUSTMENT", "100", null), accountUser, false, null);
        assertThat(receiptCount(deal)).isEqualTo(2);
    }

    /** The money list's IV state of a confirmed round, as a slip standing for the invoice drives it. */
    private void roundWithInvoice(long deal, String invoiceNumber) {
        jdbc.update("""
            INSERT INTO sales.delivery_request (ticket_id, round_no, status, invoice_number, invoice_total)
            VALUES (:t, 1, 'INVOICED', :n, 1000)
            """, new org.springframework.jdbc.core.namedparam.MapSqlParameterSource().addValue("t", deal).addValue("n", invoiceNumber));
    }

    private String ivMoneyState(String invoiceNumber) {
        return new th.co.glr.hr.salesdocuments.SalesDocumentsRepository(jdbc, tickets,
            new th.co.glr.hr.ticket.QuietRule(jdbc, 14)).taxInvoices(null, null, invoiceNumber).stream()
            .filter(r -> "IV".equals(r.kind()) && invoiceNumber.equals(r.number())).findFirst().orElseThrow().moneyState();
    }

    private long invoiceSlip(long deal, String invoiceNumber) {
        long id = send(deal, "1000", salesRep).id();
        jdbc.update("UPDATE sales.payment_slip SET source_invoice_number = :n WHERE slip_id = :id",
            new org.springframework.jdbc.core.namedparam.MapSqlParameterSource().addValue("n", invoiceNumber).addValue("id", id));
        return id;
    }

    @Test
    void confirmingASlipThatStandsForAnInvoiceMarksTheInvoicePaid() {
        // (a) the invoice slip confirmed straight from the finance page
        long dealA = createS15Deal("DEPOSIT_PAID");
        roundWithInvoice(dealA, "IVT-A");
        long slipA = invoiceSlip(dealA, "IVT-A");
        assertThat(ivMoneyState("IVT-A")).isEqualTo("SLIP_WAITING");
        service.recordPayment(dealA, payment("BALANCE", "1000", slipA), supportRecorder, false, slipA);
        assertThat(ivMoneyState("IVT-A")).isEqualTo("PAID");

        // (b) sent back, the rep attaches a new slip, account confirms that one
        long dealB = createS15Deal("DEPOSIT_PAID");
        roundWithInvoice(dealB, "IVT-B");
        long slipB = invoiceSlip(dealB, "IVT-B");
        slips.sendBack(slipB, "ไม่ชัด", supportRecorder);
        assertThat(ivMoneyState("IVT-B")).isEqualTo("SLIP_SENT");
        long again = send(dealB, "1000", salesRep).id();
        service.recordPayment(dealB, payment("BALANCE", "1000", again), accountUser, false, again);
        assertThat(ivMoneyState("IVT-B")).isEqualTo("PAID");

        // (c) attached from the invoice block (carries the number), sent back, re-attached plain, confirmed
        long dealC = createS15Deal("DEPOSIT_PAID");
        roundWithInvoice(dealC, "IVT-C");
        assertStatus(400, () -> send(dealC, "1000", "IVT-NOPE", salesRep));
        long fromIv = send(dealC, "1000", "IVT-C", salesRep).id();
        slips.sendBack(fromIv, "ไม่ชัด", supportRecorder);
        long plain = send(dealC, "1000", salesRep).id();
        service.recordPayment(dealC, payment("BALANCE", "1000", plain), accountUser, false, plain);
        assertThat(ivMoneyState("IVT-C")).isEqualTo("PAID");
    }

    /** Two tax invoices, one quotation: the first slip pays the job in full, the second must still be receivable. */
    @Test
    void aPaidUpDealStillReceivesItsWaitingSlipAsAnOverpayment() {
        long deal = createS15Deal("DEPOSIT_PAID"); // payable 107,000.00
        long first = send(deal, "107000", salesRep).id();
        long second = send(deal, "5000", salesRep).id();
        service.recordPayment(deal, payment("BALANCE", "107000", first), accountUser, false, first);
        assertThat(paymentStatusOf(deal)).isEqualTo("FULLY_PAID");
        var firstReceipt = tickets.findReceiptsByTicket(deal).get(0);

        assertThat(actionNames(deal, accountUser)).contains("RECORD_PAYMENT");
        assertThat(actionNames(deal, supportRecorder)).contains("RECORD_PAYMENT");

        service.recordPayment(deal, new RecordPaymentRequest("BALANCE", new BigDecimal("5000"), null,
            "ใบกำกับภาษีใบที่สอง", null, null, true, second), accountUser, false, second);
        PaymentSlipDto confirmed = repository.find(second).orElseThrow();
        assertThat(confirmed.status()).isEqualTo("CONFIRMED");
        assertThat(confirmed.receiptId()).isNotNull().isNotEqualTo(firstReceipt.receiptId());
        assertThat(confirmed.receiptAmount()).isEqualByComparingTo("5000");
        assertThat(tickets.findReceiptsByTicket(deal)).hasSize(2).contains(firstReceipt);
        assertThat(repository.find(first).orElseThrow().receiptId()).isEqualTo(firstReceipt.receiptId());

        // no slip waiting any more: paid up offers nothing
        assertThat(actionNames(deal, accountUser)).doesNotContain("RECORD_PAYMENT");
        assertThat(actionNames(deal, supportRecorder)).doesNotContain("RECORD_PAYMENT");
    }

    /** #160: ordered before the portal, each quotation revision was invoiced on its own and only one stays confirmed. */
    @Test
    void aPrePortalJobOwesWhatItsInvoicesAddUpTo_whenThatIsMoreThanTheConfirmedQuotation() {
        long deal = createS15Deal("DEPOSIT_PAID"); // confirmed quotation 107,000.00
        sql("UPDATE sales.ticket SET pre_portal = TRUE WHERE ticket_id = :id", deal);
        invoicedRound(deal, 1, "IVT-P1", "107000");
        invoicedRound(deal, 2, "IVT-P2", "53500");

        long first = send(deal, "107000", salesRep).id();
        service.recordPayment(deal, payment("BALANCE", "107000", first), accountUser, false, first);
        assertThat(paymentStatusOf(deal)).isNotEqualTo("FULLY_PAID");
        long second = send(deal, "53500", salesRep).id();
        service.recordPayment(deal, payment("BALANCE", "53500", second), accountUser, false, second);
        assertThat(paymentStatusOf(deal)).isEqualTo("FULLY_PAID");
        assertThat(tickets.payableAmount(deal)).isEqualByComparingTo("160500");
        assertThat(tickets.payableAmountExVat(deal)).isEqualByComparingTo("100000");

        // nor does a whole-order remaining invoice made from the confirmed quotation lower it
        issuedRemainingInvoice(deal, "1000");
        assertThat(tickets.payableAmount(deal)).isEqualByComparingTo("160500");

        // a voided invoice no longer counts
        new th.co.glr.hr.deliveryrequest.DeliveryRequestRepository(jdbc).clearInvoice(jdbc.queryForObject(
            "SELECT delivery_request_id FROM sales.delivery_request WHERE invoice_number = 'IVT-P2'",
            java.util.Map.of(), Long.class));
        sql("DELETE FROM sales.remaining_invoice WHERE ticket_id = :id", deal);
        assertThat(tickets.payableAmount(deal)).isEqualByComparingTo("107000");
    }

    @Test
    void invoicesAboveTheOrderAddNoDebtWithoutBothThePrePortalMarkAndAConfirmedQuotation() {
        long portalDeal = createS15Deal("DEPOSIT_PAID");
        invoicedRound(portalDeal, 1, "IVT-N1", "160500");
        assertThat(tickets.payableAmount(portalDeal)).isEqualByComparingTo("107000");
        issuedRemainingInvoice(portalDeal, "1000");
        assertThat(tickets.payableAmount(portalDeal)).isEqualByComparingTo("1000");

        long imported = createTicket("PROCUREMENT");
        sql("UPDATE sales.ticket SET pre_portal = TRUE WHERE ticket_id = :id", imported);
        invoicedRound(imported, 1, "IVT-I1", "160500");
        assertThat(tickets.payableAmount(imported)).isEqualByComparingTo("0");
        tickets.createQuotation(imported, "QT-I-" + imported, salesRepId, new BigDecimal("100000.00")); // issued, never confirmed
        assertThat(tickets.payableAmount(imported)).isEqualByComparingTo("107000");
    }

    private void issuedRemainingInvoice(long deal, String grandTotal) {
        jdbc.update("""
            INSERT INTO sales.remaining_invoice (ticket_id, base_number, doc_number, status, issued_at, grand_total)
            VALUES (:t, :n, :n, 'ISSUED', now(), :total)
            """, new org.springframework.jdbc.core.namedparam.MapSqlParameterSource().addValue("t", deal)
            .addValue("n", "RIT-" + deal).addValue("total", new BigDecimal(grandTotal)));
    }

    private void invoicedRound(long deal, int roundNo, String invoiceNumber, String total) {
        jdbc.update("""
            INSERT INTO sales.delivery_request (ticket_id, round_no, status, invoice_number, invoice_total)
            VALUES (:t, :r, 'INVOICED', :n, :total)
            """, new org.springframework.jdbc.core.namedparam.MapSqlParameterSource().addValue("t", deal)
            .addValue("r", roundNo).addValue("n", invoiceNumber).addValue("total", new BigDecimal(total)));
    }

    private java.util.List<String> actionNames(long deal, UserPrincipal actor) {
        return service.get(deal, actor).availableActions().stream().map(FinanceDealDto.Action::action).toList();
    }

    @Test
    void finalPaymentRefusesASlipShortOfWhatIsOwed() {
        long deal = createS15Deal("AWAITING_FINAL_PAYMENT");
        sql("UPDATE sales.ticket SET sales_stage = 'DELIVERY_SCHEDULING' WHERE ticket_id = :id", deal);
        long shortSlip = send(deal, "10", salesRep).id();

        assertStatus(409, () -> service.confirmFinalPayment(deal, accountUser, false, shortSlip));
        assertThat(receiptCount(deal)).isZero();

        long full = send(deal, "200000", salesRep).id();
        service.confirmFinalPayment(deal, accountUser, false, full);
        assertThat(paymentStatusOf(deal)).isEqualTo("FULLY_PAID");
    }

    @Test
    void returnWithdrawAndLinkNeverRecordMoney_andOnlyTheRightPeopleMayDoThem() {
        long deal = createS15Deal("DEPOSIT_PAID");
        long returned = send(deal, "500", salesRep).id();

        assertStatus(403, () -> slips.sendBack(returned, "ไม่ชัด", salesRep));
        assertStatus(400, () -> slips.sendBack(returned, " ", accountUser));
        assertThat(slips.sendBack(returned, "ไม่ชัด", supportRecorder).status()).isEqualTo("RETURNED");
        assertStatus(409, () -> slips.withdraw(returned, salesRep));

        long mine = send(deal, "500", salesRep).id();
        assertStatus(403, () -> slips.withdraw(mine, otherRep));
        assertThat(slips.withdraw(mine, salesRep).status()).isEqualTo("WITHDRAWN");

        // money already on the deal: attach the slip, record nothing
        insertPayment(deal, "DEPOSIT", new BigDecimal("500.00"));
        assertThat(repository.missing()).anyMatch(r -> r.ticketId() == deal);
        long receiptId = repository.latestManualReceiptId(deal);
        long late = send(deal, "500", otherRep).id();
        assertThat(slips.link(late, receiptId, accountUser).status()).isEqualTo("CONFIRMED");
        assertThat(receiptCount(deal)).isEqualTo(1);
        assertThat(repository.missing()).noneMatch(r -> r.ticketId() == deal);

        // another rep reads their own slips, not the owner's; ceo reads; others get nothing
        assertThat(slips.list(deal, null, otherRep)).extracting(PaymentSlipDto::id).containsExactly(late);
        assertStatus(404, () -> slips.requireReadable(mine, otherRep));
        assertThat(slips.list(deal, null, salesRep)).hasSize(3);
        assertStatus(403, () -> send(deal, "1", importUser));
        assertStatus(403, () -> slips.list(deal, null, importUser));
        assertStatus(403, () -> slips.openDeals("", accountUser));

        // a returned slip stays readable; dealOpen says whether a new one would be accepted
        assertThat(repository.find(returned).orElseThrow().dealOpen()).isTrue();
        jdbc.update("UPDATE sales.ticket SET lifecycle = 'CLOSED_LOST' WHERE ticket_id = :t", Map.of("t", deal));
        assertThat(repository.find(returned).orElseThrow().dealOpen()).isFalse();
        jdbc.update("UPDATE sales.ticket SET lifecycle = 'ACTIVE', status = 'cancelled' WHERE ticket_id = :t", Map.of("t", deal));
        assertThat(repository.find(returned).orElseThrow().dealOpen()).isFalse();
    }

    @Test
    void aWaitingSlipPutsADealWithNoDepositInAccountsSight() {
        long deal = createTicket("PRESENTATION");
        assertThat(tickets.isInAccountScope(deal)).isFalse();
        send(deal, "100", salesRep);
        assertThat(tickets.isInAccountScope(deal)).isTrue();
        // the slip is not one of the deal's documents
        assertThat(attachments.findByTicketId(deal)).isEmpty();
    }

    @Test
    void aConfirmedOrderStaysInAccountAndImportSightAtAnyStage() {
        long deal = createTicket("PRESENTATION");
        assertThat(tickets.isInAccountScope(deal)).isFalse();
        assertThat(tickets.isInImportScope(deal)).isFalse();
        tickets.updatePaymentStatusUnchecked(deal, "CUSTOMER_CONFIRMED");
        assertThat(tickets.isInAccountScope(deal)).isTrue();
        assertThat(tickets.isInImportScope(deal)).isTrue();
    }

    @Test
    void aConfirmedSlipFollowsTheReceivedAmount_andItsAmountCanBeCorrectedWithoutMovingTheMoney() {
        long deal = createS15Deal("DEPOSIT_NOTICE_ISSUED");
        long slip = send(deal, "100000", salesRep).id(); // sales typed the full price

        // the sender fixes it while it waits; accounting cannot (it confirms by the received amount instead)
        assertStatus(409, () -> slips.editAmount(slip, new BigDecimal("50000"), supportRecorder));
        assertStatus(403, () -> slips.editAmount(slip, new BigDecimal("50000"), otherRep));
        assertThat(slips.editAmount(slip, new BigDecimal("100000.00").add(BigDecimal.ONE), salesRep).amount())
            .isEqualByComparingTo("100001");
        assertStatus(400, () -> slips.editAmount(slip, new BigDecimal("100001"), salesRep));
        slips.editAmount(slip, new BigDecimal("100000"), salesRep);

        service.confirmDepositPaid(deal, accountUser, false, new BigDecimal("50000"), slip);
        PaymentSlipDto confirmed = repository.find(slip).orElseThrow();
        assertThat(confirmed.amount()).isEqualByComparingTo("50000");
        assertThat(confirmed.submittedAmount()).isEqualByComparingTo("100000");
        assertThat(confirmed.receiptAmount()).isEqualByComparingTo("50000");
        assertThat(confirmed.edits()).extracting(PaymentSlipDto.AmountEdit::source)
            .containsExactly("SENDER", "SENDER", "CONFIRM");

        // after confirm the sender and a money recorder may edit; nobody else. The receipt stays as confirmed.
        assertStatus(403, () -> slips.editAmount(slip, new BigDecimal("60000"), otherRep));
        PaymentSlipDto edited = slips.editAmount(slip, new BigDecimal("60000"), salesRep);
        assertThat(edited.amount()).isEqualByComparingTo("60000");
        assertThat(edited.receiptAmount()).isEqualByComparingTo("50000");
        assertThat(edited.submittedAmount()).isEqualByComparingTo("100000"); // set once, never overwritten
        assertThat(slips.editAmount(slip, new BigDecimal("70000"), supportRecorder).edits())
            .extracting(PaymentSlipDto.AmountEdit::source).endsWith("SENDER", "RECORDER");

        // saving the deposit amount again, even unchanged, brings the slip back to the receipt
        service.editDepositAmount(deal, accountUser, new BigDecimal("50000"));
        PaymentSlipDto followed = repository.find(slip).orElseThrow();
        assertThat(followed.amount()).isEqualByComparingTo("50000");
        assertThat(followed.edits()).extracting(PaymentSlipDto.AmountEdit::source).endsWith("DEPOSIT_EDIT");

        // a raise moves the receipt and the slip together
        service.editDepositAmount(deal, accountUser, new BigDecimal("55000"));
        assertThat(repository.find(slip).orElseThrow().amount()).isEqualByComparingTo("55000");

        long withdrawn = send(deal, "10", salesRep).id();
        slips.withdraw(withdrawn, salesRep);
        assertStatus(409, () -> slips.editAmount(withdrawn, new BigDecimal("20"), salesRep));
    }

    @Test
    void splittingAFullyPaidDepositKeepsTheTotalTheStatusAndTheSlip() {
        long deal = createS15Deal("DEPOSIT_NOTICE_ISSUED"); // payable 107,000.00
        long slip = send(deal, "107000", salesRep).id();
        service.confirmDepositPaid(deal, accountUser, false, new BigDecimal("107000"), slip);
        roundWithInvoice(deal, "IVT-SPLIT"); // total 1000.00: never compared with the goods amount

        // without asking for a split the cut is still refused; a split needs a reason, and a cut that leaves it short
        assertStatus(409, () -> service.editDepositAmount(deal, accountUser, new BigDecimal("102720")));
        assertStatus(400, () -> service.editDepositAmount(deal, accountUser, new BigDecimal("102720"), true, null, "  "));
        assertStatus(400, () -> service.editDepositAmount(deal, accountUser, new BigDecimal("107000"), true, null, "x"));
        assertStatus(409, () -> service.editDepositAmount(deal, accountUser, new BigDecimal("102720"), true, -1L, "x"));

        Long round = jdbc.queryForObject("SELECT delivery_request_id FROM sales.delivery_request WHERE ticket_id = :t",
            java.util.Map.of("t", deal), Long.class);
        service.editDepositAmount(deal, accountUser, new BigDecimal("102720"), true, round, " โอนครั้งเดียว ");

        var receipts = tickets.findReceiptsByTicket(deal);
        assertThat(receipts).hasSize(2);
        var deposit = receipts.stream().filter(r -> "DEPOSIT".equals(r.kind())).findFirst().orElseThrow();
        var goods = receipts.stream().filter(r -> "BALANCE".equals(r.kind())).findFirst().orElseThrow();
        assertThat(deposit.amount()).isEqualByComparingTo("102720");
        assertThat(goods.amount()).isEqualByComparingTo("4280");
        assertThat(goods.splitFromReceiptId()).isEqualTo(deposit.receiptId());
        assertThat(goods.receivedAt()).isEqualTo(deposit.receivedAt());
        assertThat(goods.note()).isEqualTo("แบ่งจากยอดรับมัดจำ · ค่าสินค้า IVT-SPLIT · โอนครั้งเดียว");
        assertThat(tickets.sumPaid(deal)).isEqualByComparingTo("107000");
        assertThat(tickets.findSummaryById(deal).orElseThrow().paymentStatus()).isEqualTo("FULLY_PAID");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM sales.ticket_event WHERE ticket_id = :t AND message LIKE 'แบ่งยอด%'",
            java.util.Map.of("t", deal), Integer.class)).isEqualTo(1);

        // the slip stays the whole transfer, also when the deposit is saved again, and the goods part is not "missing" one
        service.editDepositAmount(deal, accountUser, new BigDecimal("102720"));
        PaymentSlipDto kept = repository.find(slip).orElseThrow();
        assertThat(kept.amount()).isEqualByComparingTo("107000");
        assertThat(kept.receiptAmount()).isEqualByComparingTo("107000");
        assertThat(kept.status()).isEqualTo("CONFIRMED");
        assertThat(repository.list(deal, null, null)).hasSize(1);
        assertThat(kept.receiptCount()).isEqualTo(2);
        assertThat(repository.missing()).noneMatch(r -> r.ticketId() == deal);

        // lower again adds to the same receipt; a partial raise takes some back; a full raise removes it
        service.editDepositAmount(deal, accountUser, new BigDecimal("100000"), true, null, "ลดอีก");
        assertSplit(deal, slip, "100000", goods.receiptId(), "7000");
        assertStatus(400, () -> service.editDepositAmount(deal, accountUser, new BigDecimal("105000"), true, null, " "));
        service.editDepositAmount(deal, accountUser, new BigDecimal("105000"), true, null, "เพิ่ม");
        assertSplit(deal, slip, "105000", goods.receiptId(), "2000");
        service.editDepositAmount(deal, accountUser, new BigDecimal("107000"), true, null, "คืนทั้งหมด");
        assertThat(tickets.findReceiptsByTicket(deal)).singleElement()
            .satisfies(r -> assertThat(r.amount()).isEqualByComparingTo("107000"));
        assertThat(tickets.sumPaid(deal)).isEqualByComparingTo("107000");
        assertThat(repository.find(slip).orElseThrow().amount()).isEqualByComparingTo("107000");
        assertThat(repository.find(slip).orElseThrow().receiptCount()).isEqualTo(1);
    }

    private void assertSplit(long deal, long slip, String deposit, long goodsId, String goods) {
        var receipts = tickets.findReceiptsByTicket(deal);
        assertThat(receipts).hasSize(2);
        assertThat(receipts).filteredOn(r -> "DEPOSIT".equals(r.kind())).singleElement()
            .satisfies(r -> assertThat(r.amount()).isEqualByComparingTo(deposit));
        assertThat(receipts).filteredOn(r -> r.splitFromReceiptId() != null).singleElement().satisfies(r -> {
            assertThat(r.receiptId()).isEqualTo(goodsId);
            assertThat(r.amount()).isEqualByComparingTo(goods);
        });
        assertThat(tickets.sumPaid(deal)).isEqualByComparingTo("107000");
        assertThat(tickets.findSummaryById(deal).orElseThrow().paymentStatus()).isEqualTo("FULLY_PAID");
        assertThat(repository.find(slip).orElseThrow().amount()).isEqualByComparingTo("107000");
    }

    private static void assertStatus(int status, org.assertj.core.api.ThrowableAssert.ThrowingCallable call) {
        assertThatThrownBy(call).isInstanceOfSatisfying(ApiException.class,
            e -> assertThat(e.getStatus().value()).isEqualTo(status));
    }
}
