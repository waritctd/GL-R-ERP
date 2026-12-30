package th.co.glr.hr.dealquotation;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.math.BigDecimal;
import java.nio.file.Files;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.mock.web.MockMultipartFile;
import th.co.glr.hr.attachment.AttachmentRepository;
import th.co.glr.hr.attachment.FileStorageService;
import th.co.glr.hr.auth.UserPrincipal;
import th.co.glr.hr.common.ApiException;
import th.co.glr.hr.deliveryrequest.DeliveryRequestDtos;
import th.co.glr.hr.deliveryrequest.DeliveryRequestDtos.RoundDto;
import th.co.glr.hr.deliveryrequest.DeliveryRequestDtos.UpdateRequest;
import th.co.glr.hr.deliveryrequest.DeliveryRequestRepository;
import th.co.glr.hr.deliveryrequest.TaxInvoicePdfReaderTest;
import th.co.glr.hr.deliveryrequest.DeliveryRequestService;
import th.co.glr.hr.deliveryrequest.DeliveryRequestDtos.SystemDocRef;
import th.co.glr.hr.deposit.DepositNoticeService;
import th.co.glr.hr.deposit.RemainingInvoiceService;
import th.co.glr.hr.importrequest.ImportRequestService;
import th.co.glr.hr.employee.EmployeeCodeGenerator;
import th.co.glr.hr.employee.EmployeeReferenceRepository;
import th.co.glr.hr.employee.EmployeeRepository;
import th.co.glr.hr.notification.SalesNotificationMailer;
import th.co.glr.hr.notification.NotificationRepository;
import th.co.glr.hr.ticket.TicketRepository;

/**
 * V236 delivery rounds (sales side), against a real database: the request is sent with its coverage lines, one round
 * is open per order, a later round covers only what no earlier round does, only the owning side may write, files are
 * type-checked, and the warehouse division is told.
 */
class DeliveryRequestIntegrationTest extends AbstractDealDirectQuotationIntegrationTest {
    private DeliveryRequestService rounds;
    private UserPrincipal otherSales;
    private UserPrincipal warehouse;
    private static final java.time.LocalDate TODAY = java.time.LocalDate.now(java.time.ZoneId.of("Asia/Bangkok"));
    private long warehouseEmployeeId;
    private DepositNoticeService depositNotices;

    @BeforeEach
    void wireRounds() throws Exception {
        TicketRepository tickets = new TicketRepository(jdbc);
        depositNotices = mock(DepositNoticeService.class);
        // The buyer lookup is the real one (owner rule #65); every other call on this service stays a mock.
        DepositNoticeService realNotices = new DepositNoticeService(new th.co.glr.hr.deposit.DepositNoticeRepository(jdbc), tickets,
            new NotificationRepository(jdbc, SalesNotificationMailer.NO_OP), new th.co.glr.hr.deposit.DepositNoticePdfRenderer(),
            new th.co.glr.hr.customer.CustomerRepository(jdbc), new th.co.glr.hr.customerquotation.CustomerQuotationRepository(jdbc),
            th.co.glr.hr.support.DocumentBundles.noDownload(jdbc), new th.co.glr.hr.deposit.RemainingInvoiceRepository(jdbc));
        when(depositNotices.quotationBuyer(any(), any())).thenAnswer(i -> realNotices.quotationBuyer(i.getArgument(0), i.getArgument(1)));
        when(depositNotices.listedBuyer(anyLong())).thenAnswer(i -> realNotices.listedBuyer(i.getArgument(0)));
        when(depositNotices.quotationPartyCustomerId(anyLong(), any())).thenAnswer(i -> realNotices.quotationPartyCustomerId(i.getArgument(0), i.getArgument(1)));
        when(depositNotices.quotationBuyerCustomerId(any(), any())).thenAnswer(i -> realNotices.quotationBuyerCustomerId(i.getArgument(0), i.getArgument(1)));
        FileStorageService storage = new FileStorageService(Files.createTempDirectory("glr-rounds").toString());
        var built = new DeliveryRequestService(new DeliveryRequestRepository(jdbc), tickets, ticketService,
            new NotificationRepository(jdbc, SalesNotificationMailer.NO_OP), new AttachmentRepository(jdbc), storage,
            new th.co.glr.hr.auth.EmployeeAuthRepository(jdbc), quotationService, depositNotices,
            mock(RemainingInvoiceService.class), mock(ImportRequestService.class),
            new th.co.glr.hr.deliveryrequest.PrePortal(tickets, new DeliveryRequestRepository(jdbc), quotationService, ticketService),
            new th.co.glr.hr.paymentslip.PaymentSlipService(new th.co.glr.hr.paymentslip.PaymentSlipRepository(jdbc), tickets,
                depositNotices, new DeliveryRequestRepository(jdbc), new th.co.glr.hr.customer.CustomerRepository(jdbc),
                new AttachmentRepository(jdbc), storage,
                new NotificationRepository(jdbc, SalesNotificationMailer.NO_OP), new th.co.glr.hr.auth.EmployeeAuthRepository(jdbc),
                new th.co.glr.hr.audit.AuditService(new th.co.glr.hr.audit.AuditLogRepository(jdbc), new com.fasterxml.jackson.databind.ObjectMapper())),
            new th.co.glr.hr.audit.AuditService(new th.co.glr.hr.audit.AuditLogRepository(jdbc), new com.fasterxml.jackson.databind.ObjectMapper()));
        // The status list is setter-injected (package-private); wire the real catalog the way Spring does.
        var wire = DeliveryRequestService.class.getDeclaredMethod("wireShipStatuses", th.co.glr.hr.deliveryrequest.ShipStatusCatalog.class);
        wire.setAccessible(true);
        wire.invoke(built, new th.co.glr.hr.deliveryrequest.ShipStatusCatalog(jdbc));
        var wireValues = DeliveryRequestService.class.getDeclaredMethod("wireRoundValues", th.co.glr.hr.deliveryrequest.RoundValueRepository.class);
        wireValues.setAccessible(true);
        wireValues.invoke(built, new th.co.glr.hr.deliveryrequest.RoundValueRepository(jdbc));
        rounds = transactional(built);
        EmployeeRepository employees = new EmployeeRepository(jdbc, new EmployeeReferenceRepository(jdbc),
            new EmployeeCodeGenerator(jdbc));
        otherSales = actor(createEmployee(employees, "พนักงานขาย อีกคน", "sales-other-dr@glr.co.th", "SALES",
            "แผนกขาย", null), "sales");
        warehouseEmployeeId = createEmployee(employees, "พนักงานคลัง ทดสอบ", "wh-dr@glr.co.th", "WH", "คลังสินค้า", null);
        warehouse = actor(warehouseEmployeeId, "warehouse");
    }

    @Test
    void send_writesCoverageLines_refusesASecondOpenRound_andTheNextRoundCoversTheRest() {
        long ticketId = confirmedDeal();
        RoundDto draft = rounds.createDraft(ticketId, null, salesActor);
        assertThat(draft.status()).isEqualTo("DRAFT");
        assertThat(draft.roundNo()).isEqualTo(1);
        assertThat(rounds.createDraft(ticketId, null, salesActor).id()).as("same open draft").isEqualTo(draft.id());

        RoundDto sent = rounds.send(picked(draft.id()), null, salesActor);
        assertThat(sent.status()).isEqualTo("SENT");
        assertThat(sent.lines()).isNotEmpty();
        assertThat(sent.lines().stream().map(l -> l.coveredQty()).reduce(BigDecimal.ZERO, BigDecimal::add))
            .isEqualByComparingTo(jdbc.queryForObject("SELECT SUM(qty) FROM sales.ticket_item WHERE ticket_id = :t",
                Map.of("t", ticketId), BigDecimal.class));
        refusal(() -> rounds.send(picked(draft.id()), null, salesActor), HttpStatus.CONFLICT);
        assertThat(rounds.list(ticketId, salesActor).canStart()).isFalse();
        assertThat(eventKinds(ticketId)).contains("DELIVERY_REQUEST_SENT");

        // Round 1 finished covering half of every line; round 2 then covers the other half only.
        jdbc.update("UPDATE sales.delivery_request_line SET qty = qty / 2 WHERE delivery_request_id = :id", Map.of("id", draft.id()));
        jdbc.update("UPDATE sales.delivery_request SET status = 'INVOICED' WHERE delivery_request_id = :id", Map.of("id", draft.id()));
        RoundDto second = rounds.send(picked(rounds.createDraft(ticketId, null, salesActor).id()), null, salesActor);
        assertThat(second.roundNo()).isEqualTo(2);
        assertThat(second.lines().get(0).coveredQty())
            .isEqualByComparingTo(sent.lines().get(0).coveredQty().subtract(sent.lines().get(0).coveredQty().divide(new BigDecimal("2"))));

        // Everything now covered: nothing left to request.
        jdbc.update("UPDATE sales.delivery_request SET status = 'INVOICED' WHERE delivery_request_id = :id", Map.of("id", second.id()));
        refusal(() -> rounds.createDraft(ticketId, null, salesActor), HttpStatus.CONFLICT);
    }

    @Test
    void picks_sendOnlyWhatWasChosen_refuseMoreThanIsLeft_andASentBackRoundFreesItsQuantity() {
        long ticketId = confirmedDeal();
        RoundDto draft = rounds.createDraft(ticketId, null, salesActor);
        var line = draft.lines().get(0);
        BigDecimal two = new BigDecimal("2");
        java.util.function.Function<BigDecimal, UpdateRequest> pick = qty -> new UpdateRequest(null, null, null, null, null,
            null, draft.lines().stream().map(l -> new DeliveryRequestDtos.PickLine(l.itemId(),
                l.itemId() == line.itemId() ? qty : BigDecimal.ZERO)).toList());
        refusal(() -> rounds.update(draft.id(), pick.apply(line.remainingQty().add(BigDecimal.ONE)), salesActor), HttpStatus.CONFLICT);
        rounds.update(draft.id(), pick.apply(two), salesActor);

        RoundDto sent = rounds.send(picked(draft.id()), null, salesActor);
        assertThat(sent.lines()).singleElement().satisfies(l -> assertThat(l.coveredQty()).isEqualByComparingTo(two));
        BigDecimal ordered = jdbc.queryForObject("SELECT SUM(qty) FROM sales.ticket_item WHERE ticket_id = :t",
            Map.of("t", ticketId), BigDecimal.class);
        assertThat(sent.laterQty()).isEqualByComparingTo(ordered.subtract(two));

        rounds.sendBack(draft.id(), new DeliveryRequestDtos.ReturnRequest(List.of("PAYMENT_PROOF"), null), warehouse);
        assertThat(rounds.laterQty(ticketId)).isEqualByComparingTo(ordered);
    }

    @Test
    void writes_areForTheOwnerOnly_readIsTheDealRead_andFilesAreTypeChecked() {
        long ticketId = confirmedDeal();
        refusal(() -> rounds.createDraft(ticketId, null, otherSales), HttpStatus.FORBIDDEN);
        refusal(() -> rounds.createDraft(ticketId, null, warehouse), HttpStatus.FORBIDDEN);
        refusal(() -> rounds.createDraft(ticketId, null, salesManagerActor), HttpStatus.FORBIDDEN);
        refusal(() -> rounds.list(ticketId, warehouse), HttpStatus.FORBIDDEN);
        refusal(() -> rounds.list(ticketId, otherSales), HttpStatus.FORBIDDEN);
        assertThat(rounds.list(ticketId, salesManagerActor).canStart()).as("read-only viewer").isFalse();

        RoundDto draft = rounds.createDraft(ticketId, null, salesActor);
        refusal(() -> rounds.send(picked(draft.id()), null, warehouse), HttpStatus.FORBIDDEN);
        refusal(() -> rounds.update(draft.id(), new UpdateRequest(null, "x", null), otherSales), HttpStatus.FORBIDDEN);
        refusal(() -> rounds.addFile(draft.id(), new MockMultipartFile("file", "a.pdf", "application/pdf", new byte[] {1}),
            warehouse), HttpStatus.FORBIDDEN);
        // The warehouse cannot record on a draft it may not read: refused, and nothing is written.
        var drafted = new th.co.glr.hr.ticket.RoundDeliveryRequest(null, true, null, null, null, "ส่งก่อน");
        refusal(() -> rounds.recordDelivery(draft.id(), drafted, warehouse), HttpStatus.FORBIDDEN);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM sales.delivery_record WHERE ticket_id = :t", Map.of("t", ticketId), Integer.class)).isZero();

        refusal(() -> rounds.addFile(draft.id(), new MockMultipartFile("file", "run.exe", "application/octet-stream",
            new byte[] {1}), salesActor), HttpStatus.BAD_REQUEST);
        refusal(() -> rounds.addFile(draft.id(), new MockMultipartFile("file", "page.html", "text/html", new byte[] {1}),
            salesActor), HttpStatus.BAD_REQUEST);
        RoundDto withFile = rounds.addFile(draft.id(), new MockMultipartFile("file", "slip.jpg", "image/jpeg",
            new byte[] {1, 2, 3}), salesActor);
        assertThat(withFile.files()).singleElement().satisfies(f -> {
            assertThat(f.fileName()).isEqualTo("slip.jpg");
            assertThat(f.uploaderSide()).isEqualTo("SALES");
        });
    }

    @Test
    void warehouse_readsASentRoundWithoutMoney_forwardsOnceToFlagHolders_returnsWithAReason_andFilesAreSidedWarehouse() {
        long ticketId = confirmedDeal();
        refusal(() -> rounds.list(ticketId, warehouse), HttpStatus.FORBIDDEN);
        RoundDto draft = rounds.createDraft(ticketId, null, salesActor);
        refusal(() -> rounds.list(ticketId, warehouse), HttpStatus.FORBIDDEN);
        refusal(() -> rounds.forward(draft.id(), salesActor), HttpStatus.FORBIDDEN);
        refusal(() -> rounds.forward(draft.id(), warehouse), HttpStatus.CONFLICT);
        rounds.send(picked(draft.id()), null, salesActor);

        var view = rounds.list(ticketId, warehouse);
        assertThat(view.approvedQuotations()).as("no money").isEmpty();
        assertThat(view.canStart()).isFalse();
        assertThat(view.rounds()).singleElement().satisfies(r -> {
            assertThat(r.viewer().canReview()).isTrue();
            assertThat(r.viewer().canEdit()).isFalse();
        });
        refusal(() -> ticketService.get(ticketId, warehouse), HttpStatus.FORBIDDEN);

        RoundDto withFile = rounds.addFile(draft.id(), new MockMultipartFile("file", "site.jpg", "image/jpeg",
            new byte[] {1}), warehouse);
        assertThat(withFile.files()).singleElement().extracting(f -> f.uploaderSide()).isEqualTo("WAREHOUSE");

        // Sent back: needs a reason, tells owner (not the warehouse person), sales edits and re-sends.
        refusal(() -> rounds.sendBack(draft.id(), new DeliveryRequestDtos.ReturnRequest(List.of(), " "), warehouse),
            HttpStatus.BAD_REQUEST);
        refusal(() -> rounds.sendBack(draft.id(), new DeliveryRequestDtos.ReturnRequest(List.of("PAYMENT_PROOF"), null),
            salesActor), HttpStatus.FORBIDDEN);
        refusal(() -> rounds.sendBack(draft.id(), new DeliveryRequestDtos.ReturnRequest(java.util.Collections.singletonList(null), null),
            warehouse), HttpStatus.BAD_REQUEST);
        RoundDto returned = rounds.sendBack(draft.id(),
            new DeliveryRequestDtos.ReturnRequest(List.of("PAYMENT_PROOF"), "สลิปไม่ชัด"), warehouse);
        assertThat(returned.status()).isEqualTo("RETURNED");
        assertThat(returned.returnReasonCodes()).containsExactly("PAYMENT_PROOF");
        assertThat(returned.returnReasonText()).isEqualTo("สลิปไม่ชัด");
        assertThat(notices(salesActor.id(), "DELIVERY_REQUEST_RETURNED")).singleElement().asString().contains("สลิป");
        assertThat(notices(warehouseEmployeeId, "DELIVERY_REQUEST_RETURNED")).isEmpty();
        refusal(() -> rounds.forward(draft.id(), warehouse), HttpStatus.CONFLICT);
        refusal(() -> rounds.addFile(draft.id(), new MockMultipartFile("file", "b.jpg", "image/jpeg", new byte[] {1}),
            warehouse), HttpStatus.CONFLICT);
        assertThat(rounds.send(picked(draft.id()), null, salesActor).returnReasonCodes()).as("re-send clears the reason").isEmpty();
        RoundDto detailOnly = rounds.sendBack(draft.id(), new DeliveryRequestDtos.ReturnRequest(List.of(), "ขอเลขที่สั่งซื้อ"), warehouse);
        assertThat(detailOnly.returnReasonCodes()).isEmpty();
        assertThat(detailOnly.returnReasonText()).isEqualTo("ขอเลขที่สั่งซื้อ");
        rounds.send(picked(draft.id()), null, salesActor);

        // Forward: the planner herself counts as an issuer, so it works even with no flag holder.
        EmployeeRepository employees = new EmployeeRepository(jdbc, new EmployeeReferenceRepository(jdbc),
            new EmployeeCodeGenerator(jdbc));
        // The import division holds the grant here, and still does not count: it is price-free, so nobody can issue.
        long importHolder = createEmployee(employees, "ฝ่ายนำเข้า ถือสิทธิ์", "imp-holder-dr@glr.co.th", "PCIM", "ฝ่ายนำเข้า", null);
        jdbc.update("INSERT INTO hr.employee_grant (employee_id, capability) SELECT employee_id, 'ISSUE_TAX_INVOICE' FROM hr.employee WHERE employee_id = :id ON CONFLICT (employee_id, capability) WHERE revoked_at IS NULL DO NOTHING", Map.of("id", importHolder));
        // Request #141: the warehouse manager issues too, so a forward is never refused for want of a holder (she is one herself).
        // Then only an active ISSUE_TAX_INVOICE holder is told (an account user without the flag is not); a second forward is a 409.
        long issuer = createEmployee(employees, "ผู้ออกใบกำกับ ทดสอบ", "issuer-dr@glr.co.th", "AC", "บัญชี", null);
        jdbc.update("INSERT INTO hr.employee_grant (employee_id, capability) SELECT employee_id, 'ISSUE_TAX_INVOICE' FROM hr.employee WHERE employee_id = :id ON CONFLICT (employee_id, capability) WHERE revoked_at IS NULL DO NOTHING", Map.of("id", issuer));
        // Feedback #120: a planned ship date in the past is refused (and the round stays SENT); today or later is kept.
        java.time.LocalDate today = java.time.LocalDate.now(java.time.ZoneId.of("Asia/Bangkok"));
        refusal(() -> rounds.forward(draft.id(), today.minusDays(1), warehouse), HttpStatus.BAD_REQUEST);
        RoundDto forwarded = rounds.forward(draft.id(), today, warehouse);
        assertThat(forwarded.status()).isEqualTo("FORWARDED");
        assertThat(forwarded.plannedShipDate()).isEqualTo(today);
        assertThat(notices(issuer, "DELIVERY_REQUEST_FORWARDED")).hasSize(1);
        assertThat(notices(importHolder, "DELIVERY_REQUEST_FORWARDED")).as("import is never an issuer").isEmpty();
        long noFlag = createEmployee(employees, "บัญชี ไม่มีสิทธิ์", "acc-noflag-dr@glr.co.th", "AC", "บัญชี", null);
        assertThat(notices(noFlag, "DELIVERY_REQUEST_FORWARDED")).isEmpty();
        assertThat(notices(salesActor.id(), "DELIVERY_REQUEST_FORWARDED")).isEmpty();
        assertThat(notices(warehouseEmployeeId, "DELIVERY_REQUEST_FORWARDED")).isEmpty();
        refusal(() -> rounds.forward(draft.id(), warehouse), HttpStatus.CONFLICT);
        refusal(() -> rounds.sendBack(draft.id(), new DeliveryRequestDtos.ReturnRequest(List.of("PAYMENT_PROOF"), null),
            warehouse), HttpStatus.CONFLICT);
        assertThat(rounds.addFile(draft.id(), new MockMultipartFile("file", "c.jpg", "image/jpeg", new byte[] {1}),
            warehouse).files()).hasSize(2);
        assertThat(eventKinds(ticketId)).contains("DELIVERY_REQUEST_RETURNED", "DELIVERY_REQUEST_FORWARDED");

        // Feedback #120: the issuer's queue runs by the day a round ships (planned, else requested), not by which date field is set.
        long second = confirmedDeal();
        long secondRid = rounds.createDraft(second, null, salesActor).id();
        rounds.send(picked(secondRid), null, salesActor);
        rounds.forward(secondRid, warehouse);
        jdbc.update("UPDATE sales.delivery_request SET planned_ship_date = :d WHERE delivery_request_id = :id", Map.of("d", today.plusDays(6), "id", draft.id()));
        jdbc.update("UPDATE sales.delivery_request SET requested_date = :d WHERE delivery_request_id = :id", Map.of("d", today.plusDays(4), "id", secondRid));
        assertThat(rounds.invoiceQueue(null, null, actor(issuer, "employee")).stream().map(q -> q.roundId()).toList())
            .as("requested-only on the 4th day comes before planned on the 6th").containsExactly(secondRid, draft.id());
        // The date can be changed or cleared while FORWARDED, by warehouse staff only, never into the past.
        refusal(() -> rounds.setPlannedShipDate(draft.id(), today.plusDays(1), salesActor), HttpStatus.FORBIDDEN);
        refusal(() -> rounds.setPlannedShipDate(draft.id(), today.minusDays(1), warehouse), HttpStatus.BAD_REQUEST);
        assertThat(rounds.setPlannedShipDate(draft.id(), today.plusDays(1), warehouse).plannedShipDate()).isEqualTo(today.plusDays(1));
        assertThat(rounds.setPlannedShipDate(draft.id(), null, warehouse).plannedShipDate()).isNull();
        jdbc.update("UPDATE sales.delivery_request SET status = 'INVOICED' WHERE delivery_request_id = :id", Map.of("id", draft.id()));
        refusal(() -> rounds.setPlannedShipDate(draft.id(), today.plusDays(1), warehouse), HttpStatus.CONFLICT);

        // Spec 0015 S2 as changed by request #141: the status is the planner's alone (the one warehouse person here); sales,
        // account and everyone else get 403 whatever they pick, a reason is needed for a cancel or a correction.
        long rid2 = secondRid;
        var ship = (java.util.function.BiFunction<String, String, DeliveryRequestDtos.ShipStatusRequest>)
            (st, why) -> new DeliveryRequestDtos.ShipStatusRequest(st, why, "โทรก่อนถึง");
        refusal(() -> rounds.setShipStatus(rid2, ship.apply("CANCELLED", "ลูกค้าเลื่อนนัด"), salesActor), HttpStatus.FORBIDDEN);
        refusal(() -> rounds.setShipStatus(rid2, ship.apply("PICKUP_WAREHOUSE", null), salesActor), HttpStatus.FORBIDDEN);
        refusal(() -> rounds.setShipStatus(rid2, ship.apply("OTHER", null), actor(noFlag, "account")), HttpStatus.FORBIDDEN);
        refusal(() -> rounds.setShipStatus(rid2, ship.apply("DOC_CORRECTED", null), warehouse), HttpStatus.BAD_REQUEST);
        refusal(() -> rounds.setShipStatus(rid2, ship.apply("BOGUS", null), warehouse), HttpStatus.BAD_REQUEST);
        var picked = rounds.setShipStatus(rid2, ship.apply("PICKUP_WAREHOUSE", null), warehouse);
        assertThat(picked.shipStatus()).isEqualTo("PICKUP_WAREHOUSE");
        assertThat(picked.customerPickup()).as("the pickup flag only follows an INVOICED round with goods left").isFalse();
        var cancelled = rounds.setShipStatus(rid2, ship.apply("CANCELLED", "ลูกค้าเลื่อนนัด"), warehouse);
        assertThat(cancelled.shipStatus()).isEqualTo("CANCELLED");
        assertThat(cancelled.shipRemark()).isEqualTo("โทรก่อนถึง");
        assertThat(cancelled.canCancelShip()).isTrue();
        assertThat(notices(salesActor.id(), "DELIVERY_CANCELLED")).hasSize(1);
        refusal(() -> rounds.setShipStatus(rid2, ship.apply("BY_ROUND", null), salesActor), HttpStatus.FORBIDDEN);
        assertThat(rounds.setShipStatus(rid2, ship.apply("BY_ROUND", null), warehouse).customerPickup()).isFalse();
        assertThat(jdbc.queryForList("SELECT kind FROM sales.delivery_request_event WHERE delivery_request_id = :r ORDER BY event_id",
            Map.of("r", rid2), String.class)).containsExactly("STATUS_SET", "CANCEL", "STATUS_SET");
        // A delivered-side status with goods still to deliver is refused: the delivery is recorded first. #124: damaged goods tell the sales owner.
        refusal(() -> rounds.setShipStatus(rid2, ship.apply("DELIVERED", null), warehouse), HttpStatus.CONFLICT);
        assertThat(rounds.setShipStatus(rid2, ship.apply("DAMAGED", null), warehouse).shipStatus()).isEqualTo("DAMAGED");
        assertThat(notices(salesActor.id(), "DELIVERY_STATUS_CHANGED"))
            .anyMatch(n -> String.valueOf(n).contains("สินค้าชำรุด") && String.valueOf(n).contains("หมายเหตุ: โทรก่อนถึง"));
    }

    @Test
    void taxInvoice_recordsNoMoney_handsTheProofToAccount_onceTheIssuerAloneMayConfirm_andIsLiveWhereInvoiceOnFileIs() throws Exception {
        long ticketId = confirmedDeal();
        jdbc.update("UPDATE sales.quotation SET total_amount = 79500 WHERE ticket_id = :t", Map.of("t", ticketId));
        TicketRepository tickets = new TicketRepository(jdbc);
        assertThat(tickets.payableAmount(ticketId)).isEqualByComparingTo("85065.00");
        EmployeeRepository employees = new EmployeeRepository(jdbc, new EmployeeReferenceRepository(jdbc),
            new EmployeeCodeGenerator(jdbc));
        long issuerId = createEmployee(employees, "ผู้ออกใบกำกับ สอง", "issuer2-dr@glr.co.th", "QC", "คิวซี", null);
        jdbc.update("INSERT INTO hr.employee_grant (employee_id, capability) SELECT employee_id, 'ISSUE_TAX_INVOICE' FROM hr.employee WHERE employee_id = :id ON CONFLICT (employee_id, capability) WHERE revoked_at IS NULL DO NOTHING", Map.of("id", issuerId));
        UserPrincipal issuer = actor(issuerId, "employee"); // a role with no deal access: the grant is what admits it
        long rid = rounds.createDraft(ticketId, null, salesActor).id();
        // The read-all grant opens the deal's reads but never sales' private DRAFT round.
        refusal(() -> rounds.list(ticketId, issuer), HttpStatus.FORBIDDEN);
        jdbc.update("INSERT INTO hr.employee_grant (employee_id, capability) SELECT employee_id, 'READ_ALL_SALES' FROM hr.employee WHERE employee_id = :id ON CONFLICT (employee_id, capability) WHERE revoked_at IS NULL DO NOTHING", Map.of("id", issuerId));
        assertThat(rounds.list(ticketId, issuer).rounds()).isEmpty();
        rounds.send(picked(rid), null, salesActor);
        // Once sent the same flagged reader does see the round (so the empty list above was the draft filter, not a blanket no).
        assertThat(rounds.list(ticketId, issuer).rounds()).singleElement().satisfies(r -> assertThat(r.status()).isEqualTo("SENT"));
        jdbc.update("UPDATE hr.employee_grant SET revoked_at = now() WHERE capability = 'READ_ALL_SALES' AND revoked_at IS NULL AND employee_id = :id", Map.of("id", issuerId));
        refusal(() -> rounds.list(ticketId, issuer), HttpStatus.FORBIDDEN);
        assertThat(rounds.invoiceQueue(null, null, issuer)).as("not queued until the warehouse forwards it").isEmpty();
        rounds.forward(rid, warehouse);
        assertThat(rounds.invoiceQueue(null, null, issuer)).singleElement().satisfies(q -> {
            assertThat(q.roundId()).isEqualTo(rid);
            assertThat(q.plannedShipDate()).as("forwarded with no date").isNull();
            assertThat(q.invoiceFileUnconfirmed()).as("no file saved yet").isFalse();
        });
        refusal(() -> rounds.invoiceQueue(null, null, salesActor), HttpStatus.FORBIDDEN);
        // Account reads the queue without the grant (the ใบกำกับภาษี page), but still cannot act.
        UserPrincipal accountViewer = actor(warehouse.id(), "account");
        assertThat(rounds.invoiceQueue(null, null, accountViewer)).singleElement().satisfies(q -> assertThat(q.roundId()).isEqualTo(rid));
        refusal(() -> rounds.confirmInvoice(rid, null, accountViewer), HttpStatus.FORBIDDEN);
        assertThat(jdbc.queryForObject("SELECT link FROM hr.notification WHERE employee_id = :e AND type = 'DELIVERY_REQUEST_FORWARDED'",
            Map.of("e", issuerId), String.class)).isEqualTo("/tickets/" + ticketId + "?view=issue");

        // Only the holder, only the forwarded round of this order; a rep or the warehouse is refused.
        var pdf = new MockMultipartFile("file", "iv.pdf", "application/pdf", TaxInvoicePdfReaderTest.pdf(
            "Tax Invoice No. IV2611-0042", "Date 19/11/2569", "Grand Total 85,065.00"));
        refusal(() -> rounds.attachTaxInvoice(rid, pdf, salesActor), HttpStatus.FORBIDDEN);
        refusal(() -> rounds.attachTaxInvoice(rid, pdf, actor(otherSales.id(), "account")), HttpStatus.FORBIDDEN); // the planner may (request #141), account without the grant may not
        refusal(() -> rounds.attachTaxInvoice(rid, new MockMultipartFile("file", "iv.pdf", "application/pdf", new byte[] {1, 2, 3}),
            issuer), HttpStatus.BAD_REQUEST);
        var confirm = new DeliveryRequestDtos.ConfirmInvoiceRequest("IV2611-0042", java.time.LocalDate.of(2026, 11, 19),
            new BigDecimal("85065.00"), "PAID");
        refusal(() -> rounds.confirmInvoice(rid, confirm, issuer), HttpStatus.CONFLICT); // no file yet
        refusal(() -> rounds.issuedInvoices(null, null, null, salesActor), HttpStatus.FORBIDDEN);
        refusal(() -> rounds.attachPaymentProof(rid, new MockMultipartFile("file", "slip.pdf", "application/pdf", new byte[] {1}), 0, salesActor),
            HttpStatus.FORBIDDEN);
        assertThat(rounds.list(ticketId, issuer).rounds()).singleElement().satisfies(r -> assertThat(r.viewer().canIssue()).isTrue());

        var up = rounds.attachTaxInvoice(rid, pdf, issuer);
        assertThat(up.readOk()).isTrue();
        assertThat(up.read().invoiceNumber()).isEqualTo("IV2611-0042");
        assertThat(up.read().total()).isEqualByComparingTo("85065.00");
        assertThat(tickets.hasInvoiceAttachment(ticketId)).as("an unconfirmed file is not an invoice on file").isFalse();
        assertThat(rounds.invoiceQueue(null, null, issuer)).singleElement().satisfies(q -> assertThat(q.invoiceFileUnconfirmed()).isTrue());

        // Spec 0028 slice 2: the issuer uses a PDF the rep already attached; a copy becomes the invoice, the rep's row stays.
        long repFileId = rounds.addFile(rid, pdf, salesActor).files().stream().filter(f -> "OTHER".equals(f.kind())).findFirst().orElseThrow().attachmentId();
        long strayId = jdbc.queryForObject("INSERT INTO sales.attachment (ticket_id, file_name, file_path, mime_type, file_size, attach_type, uploaded_by, uploaded_at) "
            + "SELECT ticket_id, file_name, file_path, mime_type, file_size, 'OTHER', uploaded_by, uploaded_at FROM sales.attachment "
            + "WHERE attachment_id = :id RETURNING attachment_id", Map.of("id", repFileId), Long.class); // on the ticket, not on this round
        refusal(() -> rounds.prepareTaxInvoiceFromAttachment(rid, strayId, issuer), HttpStatus.NOT_FOUND);
        refusal(() -> rounds.prepareTaxInvoiceFromAttachment(rid, up.attachmentId(), issuer), HttpStatus.NOT_FOUND); // the invoice file itself
        refusal(() -> rounds.prepareTaxInvoiceFromAttachment(rid, repFileId, salesActor), HttpStatus.FORBIDDEN);
        var picked = rounds.attachTaxInvoiceFromAttachment(rid, issuer, rounds.prepareTaxInvoiceFromAttachment(rid, repFileId, issuer));
        assertThat(picked.read().invoiceNumber()).isEqualTo("IV2611-0042");
        assertThat(picked.attachmentId()).isNotIn(up.attachmentId(), repFileId);
        assertThat(rounds.list(ticketId, issuer).rounds().get(0).files()).extracting(f -> f.attachmentId())
            .contains(repFileId, picked.attachmentId()).doesNotContain(up.attachmentId());
        var trips = transactional(new th.co.glr.hr.deliverytrip.DeliveryTripService(new th.co.glr.hr.deliverytrip.DeliveryTripRepository(jdbc),
            rounds, new th.co.glr.hr.auth.EmployeeAuthRepository(jdbc), new NotificationRepository(jdbc, SalesNotificationMailer.NO_OP), transactionManager));
        assertThat(trips.home(warehouse).toInvoice()).filteredOn(r -> r.roundId() == rid).singleElement()
            .satisfies(r -> assertThat(r.invoiceFileUnconfirmed()).as("saved but not confirmed (#135)").isTrue());
        refusal(() -> rounds.confirmInvoice(rid, confirm, salesActor), HttpStatus.FORBIDDEN);
        refusal(() -> rounds.confirmInvoice(rid, new DeliveryRequestDtos.ConfirmInvoiceRequest(" ", confirm.invoiceDate(),
            confirm.total()), issuer), HttpStatus.BAD_REQUEST);
        refusal(() -> rounds.confirmInvoice(rid, new DeliveryRequestDtos.ConfirmInvoiceRequest("IV2611-0042",
            java.time.LocalDate.now().plusDays(2), confirm.total()), issuer), HttpStatus.BAD_REQUEST);

        // The deposit (70,887.50) is already on the order, so account is asked for the 14,177.50 not yet paid.
        jdbc.update("""
            INSERT INTO sales.payment_receipt (ticket_id, kind, amount, currency, received_at, recorded_by, source)
            VALUES (:t, 'DEPOSIT', 70887.50, 'THB', now(), :u, 'MANUAL')
            """, Map.of("t", ticketId, "u", issuerId));
        // The confirm needs no proof and moves no money; a proof on a PAID confirm becomes a waiting slip.
        rounds.attachPaymentProof(rid, new MockMultipartFile("file", "slip.pdf", "application/pdf", new byte[] {1}), 0, issuer);
        refusal(() -> rounds.confirmInvoice(rid, new DeliveryRequestDtos.ConfirmInvoiceRequest("IV2611-0042", confirm.invoiceDate(),
            confirm.total(), "MAYBE"), issuer), HttpStatus.BAD_REQUEST);
        RoundDto done = rounds.confirmInvoice(rid, confirm, issuer);
        assertThat(done.status()).isEqualTo("INVOICED");
        assertThat(done.invoice().paymentState()).isEqualTo("PAID");
        assertThat(done.files()).anyMatch(f -> "PAYMENT_PROOF".equals(f.kind()));
        assertThat(rounds.issuedInvoices(null, null, null, issuer).items()).singleElement().satisfies(i -> {
            assertThat(i.roundId()).isEqualTo(rid);
            assertThat(i.invoiceTotal()).isEqualByComparingTo("85065.00");
            assertThat(i.paymentState()).isEqualTo("PAID");
            assertThat(i.fileName()).isNotBlank();
        });
        assertThat(done.invoice().total()).isEqualByComparingTo("85065.00");
        assertThat(done.invoice().recordedAmount()).isEqualByComparingTo("0");
        assertThat(done.invoice().slipSent()).isTrue();
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM sales.payment_receipt WHERE source = 'TAX_INVOICE' AND ticket_id = :t",
            Map.of("t", ticketId), Integer.class)).isZero();
        assertThat(tickets.payableAmount(ticketId).subtract(tickets.sumPaid(ticketId))).isEqualByComparingTo("14177.50");
        assertThat(jdbc.queryForMap("SELECT status, money_kind, amount, transfer_date::text AS d, submitted_by FROM sales.payment_slip WHERE ticket_id = :t",
            Map.of("t", ticketId))).containsEntry("status", "PENDING").containsEntry("money_kind", "BALANCE").containsEntry("amount", new BigDecimal("14177.50"))
            .containsEntry("d", "2026-11-19").containsEntry("submitted_by", issuerId);
        assertThat(tickets.hasInvoiceAttachment(ticketId)).isTrue();
        assertThat(eventKinds(ticketId)).contains("TAX_INVOICE_CONFIRMED");
        // Neither list offers a void the write path refuses on a deal that is not active.
        assertThat(rounds.issuedInvoices(null, null, null, issuer).items().get(0).canVoid()).isTrue();
        jdbc.update("UPDATE sales.ticket SET lifecycle = 'ON_HOLD' WHERE ticket_id = :t", Map.of("t", ticketId));
        assertThat(rounds.issuedInvoices(null, null, null, issuer).items().get(0).canVoid()).isFalse();
        assertThat(rounds.list(ticketId, issuer).rounds().get(0).viewer().canVoid()).isFalse();
        refusal(() -> rounds.voidInvoice(rid, new DeliveryRequestDtos.VoidInvoiceRequest("ทดสอบ"), issuer), HttpStatus.CONFLICT);
        jdbc.update("UPDATE sales.ticket SET lifecycle = 'ACTIVE' WHERE ticket_id = :t", Map.of("t", ticketId));
        refusal(() -> rounds.confirmInvoice(rid, confirm, issuer), HttpStatus.CONFLICT);
        assertThat(rounds.list(ticketId, warehouse).rounds().get(0).invoice().total()).as("the warehouse reads the invoice total").isEqualByComparingTo("85065.00");
        assertThat(rounds.list(ticketId, warehouse).rounds().get(0).invoice().recordedAmount()).as("and no other money").isNull();
        assertThat(notices(warehouseEmployeeId, "TAX_INVOICE_CONFIRMED")).hasSize(1)
            .allMatch(n -> String.valueOf(n).contains("ฝ่ายขาย: คุณ") && (String.valueOf(n).contains("รายการสินค้าในคำขอนี้:") || String.valueOf(n).contains("รายการสินค้า:")));
        assertThat(notices(salesActor.id(), "TAX_INVOICE_CONFIRMED")).hasSize(1);
        assertThat(notices(issuerId, "TAX_INVOICE_CONFIRMED")).isEmpty();

        // A void withdraws the slip it made, so account is not left holding a proof for a cancelled invoice.
        rounds.voidInvoice(rid, new DeliveryRequestDtos.VoidInvoiceRequest("พิมพ์ยอดผิด"), issuer);
        String slipStatus = "SELECT status FROM sales.payment_slip WHERE ticket_id = :t";
        // Spec 0030: the void clears the round, so the cancelled list reads the copy kept just before it, slip state included.
        assertThat(rounds.cancelledInvoices(null, null, null, issuer).items()).singleElement().satisfies(v -> {
            assertThat(v.invoiceNumber()).isEqualTo("IV2611-0042");
            assertThat(v.invoiceTotal()).isEqualByComparingTo("85065.00");
            assertThat(v.reason()).isEqualTo("พิมพ์ยอดผิด");
            assertThat(v.paymentState()).isEqualTo("SLIP_PENDING");
            assertThat(v.roundId()).isEqualTo(rid);
            assertThat(v.buyerName()).isNotBlank();
        });
        assertThat(rounds.invoiceQueue(null, null, issuer)).singleElement().satisfies(q -> assertThat(q.facts().voidedBefore()).isTrue());
        assertThat(jdbc.queryForObject(slipStatus, Map.of("t", ticketId), String.class)).isEqualTo("WITHDRAWN");
        // Account already holds a waiting slip, even a small one with money still owed: a re-confirm sends no second one.
        jdbc.update("UPDATE sales.payment_slip SET status = 'PENDING', note = 'other', source_invoice_number = NULL, amount = 1 WHERE ticket_id = :t", Map.of("t", ticketId));
        rounds.attachTaxInvoice(rid, pdf, issuer);
        rounds.attachPaymentProof(rid, new MockMultipartFile("file", "slip2.pdf", "application/pdf", new byte[] {1}), 1, issuer);
        rounds.confirmInvoice(rid, confirm, issuer);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM sales.payment_slip WHERE ticket_id = :t", Map.of("t", ticketId), Integer.class))
            .isEqualTo(1);
        // A slip attached after the confirm is sent to account like a PAID confirm's, and the round turns PAID.
        jdbc.update("UPDATE sales.payment_slip SET status = 'WITHDRAWN' WHERE ticket_id = :t", Map.of("t", ticketId));
        jdbc.update("UPDATE sales.delivery_request SET payment_state = NULL WHERE delivery_request_id = :r", Map.of("r", rid));
        assertThat(rounds.issuedInvoices(null, null, null, issuer).items().get(0).hasPaymentProof()).isTrue();
        var late = rounds.attachPaymentProof(rid, new MockMultipartFile("file", "slip3.pdf", "application/pdf", new byte[] {1}), 1, issuer);
        assertThat(late.slip()).isEqualTo("SENT");
        assertThat(late.round().invoice().paymentState()).isEqualTo("PAID");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM sales.payment_slip WHERE ticket_id = :t AND status = 'PENDING'", Map.of("t", ticketId), Integer.class))
            .isEqualTo(1);
        // once account confirmed it, a replaced slip sends no second one (the money is not counted twice)
        jdbc.update("UPDATE sales.payment_slip SET status = 'CONFIRMED' WHERE ticket_id = :t AND status = 'PENDING'", Map.of("t", ticketId));
        assertThat(rounds.attachPaymentProof(rid, new MockMultipartFile("file", "slip4.pdf", "application/pdf", new byte[] {1}), 1, issuer).slip())
            .isEqualTo("NONE");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM sales.payment_slip WHERE ticket_id = :t AND status IN ('PENDING','CONFIRMED')", Map.of("t", ticketId), Integer.class))
            .isEqualTo(1);
    }

    @Test
    void invoiceTotal_mayBeZero_andACorrectionMovesOrWithdrawsTheWaitingSlip_withinTheOrderValue_byCorrectorsOnly() throws Exception {
        long ticketId = confirmedDeal();
        jdbc.update("UPDATE sales.quotation SET total_amount = 79500 WHERE ticket_id = :t", Map.of("t", ticketId));
        UserPrincipal issuer = issuer("issuer-total@glr.co.th");
        long rid = rounds.createDraft(ticketId, null, salesActor).id();
        rounds.send(picked(rid), null, salesActor);
        rounds.forward(rid, warehouse);
        rounds.attachTaxInvoice(rid, new MockMultipartFile("file", "iv.pdf", "application/pdf",
            TaxInvoicePdfReaderTest.pdf("No. IV2611-0501", "Grand Total 0.00")), issuer);
        rounds.attachPaymentProof(rid, new MockMultipartFile("file", "slip.pdf", "application/pdf", new byte[] {1}), 0, issuer);
        String slips = "SELECT COUNT(*) FROM sales.payment_slip WHERE ticket_id = :t";
        String slip = "SELECT status, amount FROM sales.payment_slip WHERE ticket_id = :t";

        RoundDto done = rounds.confirmInvoice(rid, new DeliveryRequestDtos.ConfirmInvoiceRequest("IV2611-0501",
            java.time.LocalDate.now(), BigDecimal.ZERO, "PAID"), issuer);
        assertThat(done.invoice().total()).isEqualByComparingTo("0");
        assertThat(jdbc.queryForObject(slips, Map.of("t", ticketId), Integer.class)).as("nothing to collect, no slip").isZero();

        // A slip waiting for this invoice follows a corrected total.
        jdbc.update("UPDATE sales.delivery_request SET invoice_total = 500 WHERE delivery_request_id = :r", Map.of("r", rid));
        rounds.attachPaymentProof(rid, new MockMultipartFile("file", "slip2.pdf", "application/pdf", new byte[] {1}), 0, issuer);
        assertThat(rounds.issuedInvoices(null, null, null, issuer).items().get(0).slipPending()).isTrue();
        // Account in scope, without the issuer grant, is offered the edit on the deal page and may make it.
        UserPrincipal account = actor(createEmployee(new EmployeeRepository(jdbc, new EmployeeReferenceRepository(jdbc),
            new EmployeeCodeGenerator(jdbc)), "บัญชี แก้ยอด", "acc-total@glr.co.th", "AC", "บัญชี", null), "account");
        assertThat(rounds.list(ticketId, account).rounds()).singleElement().satisfies(r -> {
            assertThat(r.viewer().canEditTotal()).isTrue();
            assertThat(r.viewer().slipPending()).isTrue();
        });
        assertThat(rounds.issuedInvoices(null, null, null, account).items()).singleElement().satisfies(i -> {
            assertThat(i.canEditTotal()).isTrue();
            assertThat(i.canVoid()).isFalse();
        });
        rounds.editInvoiceTotal(rid, total("450.00"), account);
        rounds.editInvoiceTotal(rid, total("400.00"), issuer);
        assertThat(jdbc.queryForMap(slip, Map.of("t", ticketId))).containsEntry("status", "PENDING").containsEntry("amount", new BigDecimal("400.00"));
        assertThat(eventKinds(ticketId)).contains("TAX_INVOICE_CONFIRMED");

        assertThat(refusal(() -> rounds.editInvoiceTotal(rid, total("90000"), issuer), HttpStatus.BAD_REQUEST).getMessage()).contains("เกินมูลค่างาน");
        refusal(() -> rounds.editInvoiceTotal(rid, total("-1"), issuer), HttpStatus.BAD_REQUEST);
        refusal(() -> rounds.editInvoiceTotal(rid, total("1"), salesActor), HttpStatus.FORBIDDEN);
        refusal(() -> rounds.editInvoiceTotal(rid, total("1"), warehouse), HttpStatus.FORBIDDEN);

        rounds.editInvoiceTotal(rid, total("0"), issuer);
        assertThat(jdbc.queryForMap(slip, Map.of("t", ticketId))).containsEntry("status", "WITHDRAWN");
        assertThat(rounds.issuedInvoices(null, null, null, issuer).items()).singleElement().satisfies(i -> {
            assertThat(i.invoiceTotal()).isEqualByComparingTo("0");
            assertThat(i.canEditTotal()).isTrue();
        });
    }

    /** #160 raises what a pre-portal job owes to its invoice sum; the invoice cap must not follow it. */
    @Test
    void aPrePortalJobInvoicedAboveItsQuotation_keepsTheCapAtTheQuotation() throws Exception {
        long ticketId = confirmedDeal();
        jdbc.update("UPDATE sales.quotation SET total_amount = 1000 WHERE ticket_id = :t", Map.of("t", ticketId));
        jdbc.update("UPDATE sales.ticket SET pre_portal = TRUE WHERE ticket_id = :t", Map.of("t", ticketId));
        UserPrincipal issuer = issuer("issuer-floor@glr.co.th");
        long rid = rounds.createDraft(ticketId, null, salesActor).id();
        rounds.send(picked(rid), null, salesActor);
        rounds.forward(rid, warehouse);
        invoice(rid, "IV2611-0601", "1070.00", issuer);
        jdbc.update("UPDATE sales.quotation SET total_amount = 500 WHERE ticket_id = :t", Map.of("t", ticketId));
        assertThat(new TicketRepository(jdbc).payableAmount(ticketId)).isEqualByComparingTo("1070");

        assertThat(refusal(() -> rounds.editInvoiceTotal(rid, total("1000.00"), issuer), HttpStatus.BAD_REQUEST).getMessage())
            .contains("เกินมูลค่างาน");
    }

    private static DeliveryRequestDtos.InvoiceTotalRequest total(String baht) {
        return new DeliveryRequestDtos.InvoiceTotalRequest(new BigDecimal(baht), "พิมพ์ยอดผิด");
    }

    @Test
    void oldRoundsThatRecordedMoney_keepTheCeilingAndTheVoid_andAReconfirmRecordsNothing() throws Exception {
        long ticketId = confirmedDeal();
        jdbc.update("UPDATE sales.quotation SET total_amount = 79500 WHERE ticket_id = :t", Map.of("t", ticketId));
        EmployeeRepository employees = new EmployeeRepository(jdbc, new EmployeeReferenceRepository(jdbc),
            new EmployeeCodeGenerator(jdbc));
        long issuerId = createEmployee(employees, "ผู้ออกใบกำกับ สาม", "issuer3-dr@glr.co.th", "AC", "บัญชี", null);
        jdbc.update("INSERT INTO hr.employee_grant (employee_id, capability) SELECT employee_id, 'ISSUE_TAX_INVOICE' FROM hr.employee WHERE employee_id = :id ON CONFLICT (employee_id, capability) WHERE revoked_at IS NULL DO NOTHING", Map.of("id", issuerId));
        UserPrincipal issuer = actor(issuerId, "account");
        TicketRepository tickets = new TicketRepository(jdbc);

        long r1 = rounds.createDraft(ticketId, null, salesActor).id();
        rounds.send(picked(r1), null, salesActor);
        rounds.forward(r1, warehouse);
        legacyInvoice(r1, "IV2611-0001", "70887.50", issuer);
        assertThat(tickets.sumPaid(ticketId)).isEqualByComparingTo("70887.50");
        assertThat(jdbc.queryForObject("SELECT kind FROM sales.payment_receipt WHERE receipt_ref = 'IV2611-0001'", Map.of(), String.class))
            .as("an invoice is never the deposit").isEqualTo("BALANCE");

        jdbc.update("UPDATE sales.delivery_request_line SET qty = qty / 2 WHERE delivery_request_id = :id", Map.of("id", r1));
        long r2 = rounds.createDraft(ticketId, null, salesActor).id();
        rounds.send(picked(r2), null, salesActor);
        rounds.forward(r2, warehouse);
        legacyInvoice(r2, "IV2611-0002", "14177.50", issuer);
        assertThat(tickets.payableAmount(ticketId).subtract(tickets.sumPaid(ticketId))).isEqualByComparingTo("0.00");
        List<BigDecimal> recorded = jdbc.queryForList("SELECT recorded_amount FROM sales.delivery_request WHERE ticket_id = :t ORDER BY round_no",
            Map.of("t", ticketId), BigDecimal.class);
        assertThat(recorded).hasSize(2);
        assertThat(recorded.get(0)).isEqualByComparingTo("70887.50");
        assertThat(recorded.get(1)).isEqualByComparingTo("14177.50");

        // The ceiling: the order's invoices together never exceed what it is worth; the refusal says what is left.
        jdbc.update("UPDATE sales.delivery_request_line SET qty = qty / 2 WHERE delivery_request_id = :id", Map.of("id", r2));
        long r3 = rounds.createDraft(ticketId, null, salesActor).id();
        rounds.send(picked(r3), null, salesActor);
        rounds.forward(r3, warehouse);
        rounds.attachTaxInvoice(r3, new MockMultipartFile("file", "IV2611-0003.pdf", "application/pdf",
            TaxInvoicePdfReaderTest.pdf("No. IV2611-0003", "Grand Total 1.00")), issuer);
        var over = new DeliveryRequestDtos.ConfirmInvoiceRequest("IV2611-0003", java.time.LocalDate.now(), new BigDecimal("1.01"));
        // ฿1.00 over is tolerated (Express rounds VAT per line); ฿1.01 over is refused, saying what is left.
        assertThat(refusal(() -> rounds.confirmInvoice(r3, over, issuer), HttpStatus.BAD_REQUEST).getMessage()).contains("฿0.00");

        // Only the LATEST invoiced round can be voided (r1 rests under r2's money); r3 waiting FORWARDED does not matter.
        refusal(() -> rounds.voidInvoice(r1, new DeliveryRequestDtos.VoidInvoiceRequest("พิมพ์ยอดผิด"), issuer), HttpStatus.CONFLICT);
        var shown = rounds.list(ticketId, issuer).rounds();
        assertThat(shown.stream().filter(r -> r.id() == r1).findFirst().orElseThrow().viewer()).satisfies(v -> {
            assertThat(v.canVoid()).isFalse();
            assertThat(v.voidBlockedReason()).contains("คำขอส่งของ ครั้งที่ 2");
        });
        assertThat(shown.stream().filter(r -> r.id() == r2).findFirst().orElseThrow().viewer().canVoid()).isTrue();

        // Void: only the TAX_INVOICE receipt of that round goes, outstanding is restored exactly, the round is FORWARDED again.
        refusal(() -> rounds.voidInvoice(r2, new DeliveryRequestDtos.VoidInvoiceRequest("พิมพ์ยอดผิด"), salesActor), HttpStatus.FORBIDDEN);
        refusal(() -> rounds.voidInvoice(r2, new DeliveryRequestDtos.VoidInvoiceRequest("พิมพ์ยอดผิด"), warehouse), HttpStatus.FORBIDDEN);
        refusal(() -> rounds.voidInvoice(r2, new DeliveryRequestDtos.VoidInvoiceRequest(" "), issuer), HttpStatus.BAD_REQUEST);
        jdbc.update("INSERT INTO sales.delivery_record (ticket_id, source, delivered_by, delivery_request_id) VALUES (:t, 'WAREHOUSE', :u, :r)",
            Map.of("t", ticketId, "u", issuerId, "r", r2));
        refusal(() -> rounds.voidInvoice(r2, new DeliveryRequestDtos.VoidInvoiceRequest("พิมพ์ยอดผิด"), issuer), HttpStatus.CONFLICT);
        // #117: the void is shut (a delivery rests on it), but a wrong FILE can still be swapped; only the file changes.
        String fileSql = "SELECT invoice_attachment_id FROM sales.delivery_request WHERE delivery_request_id = :r";
        long wrong = jdbc.queryForObject(fileSql, Map.of("r", r2), Long.class);
        var right = new MockMultipartFile("file", "right.pdf", "application/pdf", TaxInvoicePdfReaderTest.pdf("No. IV2611-0002"));
        var paidBefore = tickets.sumPaid(ticketId);
        refusal(() -> rounds.replaceInvoiceFile(r2, right, wrong, "ไฟล์ผิดคน", salesActor), HttpStatus.FORBIDDEN);
        refusal(() -> rounds.replaceInvoiceFile(r2, right, wrong, "ไฟล์ผิดคน", warehouse), HttpStatus.FORBIDDEN);
        refusal(() -> rounds.replaceInvoiceFile(r2, new MockMultipartFile("file", "x.pdf", "application/pdf", new byte[] {1}), wrong, "ไฟล์ผิดคน", issuer),
            HttpStatus.BAD_REQUEST);
        RoundDto swapped = rounds.replaceInvoiceFile(r2, right, wrong, "ไฟล์ผิดคน", issuer).round();
        assertThat(swapped.status()).isEqualTo("INVOICED");
        assertThat(swapped.invoice().number()).isEqualTo("IV2611-0002");
        assertThat(swapped.files()).filteredOn(f -> "INVOICE".equals(f.kind())).extracting(f -> f.fileName()).containsExactly("right.pdf");
        assertThat(jdbc.queryForObject(fileSql, Map.of("r", r2), Long.class)).isNotEqualTo(wrong);
        assertThat(tickets.sumPaid(ticketId)).isEqualByComparingTo(paidBefore);
        assertThat(eventKinds(ticketId)).contains("TAX_INVOICE_FILE_REPLACED");
        refusal(() -> rounds.replaceInvoiceFile(r2, right, wrong, "x", issuer), HttpStatus.BAD_REQUEST);
        assertThat(jdbc.queryForList("SELECT kind FROM sales.delivery_request_event WHERE delivery_request_id = :r", Map.of("r", r2), String.class))
            .containsExactly("DOC_CORRECTION");
        refusal(() -> rounds.replaceInvoiceFile(r2, right, wrong, "ไฟล์ผิดคน", issuer), HttpStatus.CONFLICT); // a stale screen
        assertThat(notices(salesActor.id(), "TAX_INVOICE_CONFIRMED")).anyMatch(n -> String.valueOf(n).contains("เปลี่ยนไฟล์"));
        // Account in scope, without the issuer grant, may swap too.
        var account = actor(createEmployee(employees, "บัญชี เปลี่ยนไฟล์", "acc-swap-dr@glr.co.th", "AC", "บัญชี", null), "account");
        rounds.replaceInvoiceFile(r2, right, jdbc.queryForObject(fileSql, Map.of("r", r2), Long.class), "ไฟล์ผิดคน", account);
        jdbc.update("DELETE FROM sales.delivery_record WHERE delivery_request_id = :r", Map.of("r", r2));
        RoundDto back = rounds.voidInvoice(r2, new DeliveryRequestDtos.VoidInvoiceRequest("พิมพ์ยอดผิด"), issuer);
        assertThat(back.status()).isEqualTo("FORWARDED");
        assertThat(back.invoice()).isNull();
        assertThat(tickets.payableAmount(ticketId).subtract(tickets.sumPaid(ticketId))).isEqualByComparingTo("14177.50");
        assertThat(tickets.sumPaid(ticketId)).isEqualByComparingTo("70887.50");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM sales.payment_receipt WHERE receipt_ref = 'IV2611-0001'", Map.of(), Integer.class)).isEqualTo(1);
        assertThat(eventKinds(ticketId)).contains("TAX_INVOICE_VOIDED");
        assertThat(notices(salesActor.id(), "TAX_INVOICE_VOIDED")).hasSize(1);
        // The number is free again, and the same round can be confirmed anew.
        rounds.confirmInvoice(r2, new DeliveryRequestDtos.ConfirmInvoiceRequest("IV2611-0002", java.time.LocalDate.now(),
            new BigDecimal("14177.50")), issuer);
        assertThat(tickets.payableAmount(ticketId).subtract(tickets.sumPaid(ticketId))).isEqualByComparingTo("14177.50");
    }

    @Test
    void aMistypedInvoiceIsVoidedBesideAnotherForwardedRound_theOrderIsNeverJammed_andPaymentStatusFollowsTheMoney() throws Exception {
        long ticketId = confirmedDeal();
        jdbc.update("UPDATE sales.quotation SET total_amount = 79500 WHERE ticket_id = :t", Map.of("t", ticketId)); // payable 85,065
        UserPrincipal issuer = issuer("issuer5-dr@glr.co.th");
        TicketRepository tickets = new TicketRepository(jdbc);
        String before = paymentStatus(ticketId);

        long r1 = rounds.createDraft(ticketId, null, salesActor).id();
        rounds.send(picked(r1), null, salesActor);
        rounds.forward(r1, warehouse);
        legacyInvoice(r1, "IV2611-0101", "70000.00", issuer); // typed too large: it should have been 50,000
        assertThat(paymentStatus(ticketId)).as("the invoice money advanced the track").isNotEqualTo(before);
        jdbc.update("UPDATE sales.delivery_request_line SET qty = qty / 2 WHERE delivery_request_id = :id", Map.of("id", r1));
        long r2 = rounds.createDraft(ticketId, null, salesActor).id();
        rounds.send(picked(r2), null, salesActor);
        rounds.forward(r2, warehouse);
        rounds.attachTaxInvoice(r2, new MockMultipartFile("file", "IV2611-0102.pdf", "application/pdf",
            TaxInvoicePdfReaderTest.pdf("No. IV2611-0102", "Grand Total 30,000.00")), issuer);
        var second = new DeliveryRequestDtos.ConfirmInvoiceRequest("IV2611-0102", java.time.LocalDate.now(), new BigDecimal("30000.00"));
        refusal(() -> rounds.confirmInvoice(r2, second, issuer), HttpStatus.BAD_REQUEST); // 100,000 > 85,065 + 1

        // r1 is the latest invoiced round, r2 only waits FORWARDED: the void works, and the money, status and number go back.
        rounds.voidInvoice(r1, new DeliveryRequestDtos.VoidInvoiceRequest("พิมพ์ยอดผิด"), issuer);
        assertThat(tickets.sumPaid(ticketId)).isEqualByComparingTo("0");
        assertThat(paymentStatus(ticketId)).as("no money left: status back, stage untouched").isEqualTo(before);
        assertThat(jdbc.queryForObject("SELECT message FROM sales.ticket_event WHERE kind = 'TAX_INVOICE_VOIDED' AND ticket_id = :t",
            Map.of("t", ticketId), String.class)).contains("ไม่ย้อนกลับ");
        // An upload begun before the void is refused; one made from the reloaded screen lands.
        var slip = new MockMultipartFile("file", "slip.pdf", "application/pdf", new byte[] {1});
        refusal(() -> rounds.attachPaymentProof(r1, slip, 0, issuer), HttpStatus.CONFLICT);
        int issuance = rounds.list(ticketId, issuer).rounds().stream().filter(r -> r.id() == r1).findFirst().orElseThrow().invoiceIssuance();
        assertThat(rounds.attachPaymentProof(r1, slip, issuance, issuer).round().files()).anyMatch(f -> "PAYMENT_PROOF".equals(f.kind()));
        refusal(() -> rounds.attachPaymentProof(r1, slip, 0, issuer), HttpStatus.CONFLICT);
        assertThat(rounds.list(ticketId, issuer).rounds().stream().filter(r -> r.id() == r1).findFirst().orElseThrow().files())
            .filteredOn(f -> "PAYMENT_PROOF".equals(f.kind())).as("the refused upload keeps the current proof").hasSize(1);
        rounds.confirmInvoice(r1, new DeliveryRequestDtos.ConfirmInvoiceRequest("IV2611-0101", java.time.LocalDate.now(),
            new BigDecimal("50000.00")), issuer);
        var clash = new DeliveryRequestDtos.ConfirmInvoiceRequest("iv2611 0101", java.time.LocalDate.now(), new BigDecimal("30000.00"));
        assertThat(refusal(() -> rounds.confirmInvoice(r2, clash, issuer), HttpStatus.CONFLICT).getMessage())
            .contains("iv2611 0101").contains("ถูกยืนยันไว้ในงาน")
            .contains(jdbc.queryForObject("SELECT code FROM sales.ticket WHERE ticket_id = :t", Map.of("t", ticketId), String.class));
        assertThat(rounds.confirmInvoice(r2, second, issuer).status()).isEqualTo("INVOICED");
        assertThat(tickets.sumPaid(ticketId)).as("a confirm records nothing").isEqualByComparingTo("0");
    }

    @Test
    void voidSubtractsExactlyWhatTheInvoiceReceiptDidToTheExpectedPayments() throws Exception {
        long ticketId = confirmedDeal();
        jdbc.update("UPDATE sales.quotation SET total_amount = 79500 WHERE ticket_id = :t", Map.of("t", ticketId));
        UserPrincipal issuer = issuer("issuer6-dr@glr.co.th");
        long r1 = rounds.createDraft(ticketId, null, salesActor).id();
        rounds.send(picked(r1), null, salesActor);
        rounds.forward(r1, warehouse);
        var confirm = (java.util.function.Function<String, DeliveryRequestDtos.ConfirmInvoiceRequest>) total ->
            new DeliveryRequestDtos.ConfirmInvoiceRequest("IV2611-0301", java.time.LocalDate.now(), new BigDecimal(total));
        var void_ = new DeliveryRequestDtos.VoidInvoiceRequest("พิมพ์ยอดผิด");
        rounds.attachTaxInvoice(r1, new MockMultipartFile("file", "IV2611-0301.pdf", "application/pdf",
            TaxInvoicePdfReaderTest.pdf("No. IV2611-0301", "Grand Total 100.00")), issuer);

        // 1) The receipt of 100 filled row A (60) and put 40 on row B: after the void both show nothing from it.
        long a = expectedRow(ticketId, "ON_DELIVERY", "60.00", 0);
        long b = expectedRow(ticketId, "BALANCE", "100.00", 7);
        confirmLegacy(r1, confirm.apply("100.00"), issuer);
        assertThat(expected(a)).containsEntry("status", "RECEIVED");
        assertThat((BigDecimal) expected(b).get("received_amount")).isEqualByComparingTo("40.00");
        rounds.voidInvoice(r1, void_, issuer);
        for (long id : new long[] {a, b}) {
            assertThat(expected(id)).containsEntry("status", "OPEN").containsEntry("receipt_id", null);
            assertThat((BigDecimal) expected(id).get("received_amount")).isEqualByComparingTo("0");
        }

        // 2) Row A (100) had 60 from a manual receipt; the invoice receipt of 50 completed it and spilled 10: after the
        //    void A shows 60 again and the next row 0.
        jdbc.update("DELETE FROM sales.expected_payment WHERE ticket_id = :t", Map.of("t", ticketId));
        jdbc.update("""
            INSERT INTO sales.payment_receipt (ticket_id, kind, amount, currency, received_at, recorded_by, source)
            VALUES (:t, 'BALANCE', 60, 'THB', now(), :u, 'MANUAL')
            """, Map.of("t", ticketId, "u", issuer.id()));
        long a2 = expectedRow(ticketId, "ON_DELIVERY", "100.00", 0);
        long b2 = expectedRow(ticketId, "BALANCE", "100.00", 7);
        jdbc.update("UPDATE sales.expected_payment SET received_amount = 60 WHERE expected_payment_id = :id", Map.of("id", a2));
        confirmLegacy(r1, confirm.apply("110.00"), issuer); // paid 60 -> 110 counted: 50 recorded
        assertThat(expected(a2)).containsEntry("status", "RECEIVED");
        assertThat((BigDecimal) expected(b2).get("received_amount")).isEqualByComparingTo("10.00");
        rounds.voidInvoice(r1, void_, issuer);
        assertThat(expected(a2)).containsEntry("status", "OPEN");
        assertThat((BigDecimal) expected(a2).get("received_amount")).isEqualByComparingTo("60.00");
        assertThat((BigDecimal) expected(b2).get("received_amount")).isEqualByComparingTo("0");

        // 3) The manual 60 was recorded before any expected row existed: a void never moves it onto a row.
        jdbc.update("DELETE FROM sales.expected_payment WHERE ticket_id = :t", Map.of("t", ticketId));
        long a3 = expectedRow(ticketId, "ON_DELIVERY", "100.00", 0);
        confirmLegacy(r1, confirm.apply("110.00"), issuer); // 50 recorded: row A3 shows 50
        assertThat((BigDecimal) expected(a3).get("received_amount")).isEqualByComparingTo("50.00");
        rounds.voidInvoice(r1, void_, issuer);
        assertThat((BigDecimal) expected(a3).get("received_amount")).isEqualByComparingTo("0");
        assertThat(expected(a3)).containsEntry("status", "OPEN");
    }

    @Test
    void aVoidIsRefusedOnceAnyLaterMoneyOrExpressMatchRestsOnTheInvoice_andAQueuedTwinNeverBlocksIt() throws Exception {
        long ticketId = confirmedDeal();
        jdbc.update("UPDATE sales.quotation SET total_amount = 79500 WHERE ticket_id = :t", Map.of("t", ticketId));
        UserPrincipal issuer = issuer("issuer7-dr@glr.co.th");
        long r1 = rounds.createDraft(ticketId, null, salesActor).id();
        rounds.send(picked(r1), null, salesActor);
        rounds.forward(r1, warehouse);
        var body = new DeliveryRequestDtos.VoidInvoiceRequest("พิมพ์ยอดผิด");
        legacyInvoice(r1, "IV2611-0401", "1000.00", issuer);
        long receipt = jdbc.queryForObject("SELECT receipt_id FROM sales.payment_receipt WHERE source = 'TAX_INVOICE' AND ticket_id = :t",
            Map.of("t", ticketId), Long.class);

        // A queued Express row that merely looks like this money does not block the void: the row survives, suggestion cleared.
        long importId = jdbc.queryForObject("INSERT INTO sales.receipt_import (file_name, uploaded_by) VALUES ('t.csv', :u) RETURNING import_id",
            Map.of("u", issuer.id()), Long.class);
        jdbc.update("""
            INSERT INTO sales.receipt_import_row (import_id, doc_no, doc_date, amount, reason, suggested_receipt_id)
            VALUES (:i, 'RE-V-1', CURRENT_DATE, 1000, 'POSSIBLE_MANUAL_DUPLICATE', :r)
            """, Map.of("i", importId, "r", receipt));
        rounds.voidInvoice(r1, body, issuer);
        assertThat(jdbc.queryForMap("SELECT status, suggested_receipt_id FROM sales.receipt_import_row WHERE doc_no = 'RE-V-1'", Map.of()))
            .containsEntry("status", "UNMATCHED").containsEntry("suggested_receipt_id", null);

        // A row RESOLVED against the receipt blocks it, with the reason shown to the viewer.
        legacyInvoice(r1, "IV2611-0401", "1000.00", issuer);
        long receipt2 = jdbc.queryForObject("SELECT receipt_id FROM sales.payment_receipt WHERE source = 'TAX_INVOICE' AND ticket_id = :t",
            Map.of("t", ticketId), Long.class);
        jdbc.update("""
            INSERT INTO sales.receipt_import_row (import_id, doc_no, doc_date, amount, reason, status, resolved_ticket_id, receipt_id,
                   resolved_by, resolved_at)
            VALUES (:i, 'RE-V-2', CURRENT_DATE, 1000, 'POSSIBLE_MANUAL_DUPLICATE', 'RESOLVED', :t, :r, :u, now())
            """, Map.of("i", importId, "t", ticketId, "r", receipt2, "u", issuer.id()));
        assertThat(refusal(() -> rounds.voidInvoice(r1, body, issuer), HttpStatus.CONFLICT).getMessage()).contains("Express");
        assertThat(rounds.list(ticketId, issuer).rounds().get(0).viewer().voidBlockedReason()).contains("Express");
        jdbc.update("DELETE FROM sales.receipt_import_row WHERE doc_no = 'RE-V-2'", Map.of());

        // Any receipt recorded after the invoice blocks it: account adjusts the amount instead.
        jdbc.update("""
            INSERT INTO sales.payment_receipt (ticket_id, kind, amount, currency, received_at, recorded_by, source)
            VALUES (:t, 'BALANCE', 5, 'THB', now(), :u, 'MANUAL')
            """, Map.of("t", ticketId, "u", issuer.id()));
        assertThat(refusal(() -> rounds.voidInvoice(r1, body, issuer), HttpStatus.CONFLICT).getMessage())
            .contains("มีการบันทึกรับเงินหลังใบกำกับนี้แล้ว ให้ฝ่ายบัญชีปรับยอด");
        assertThat(rounds.list(ticketId, issuer).rounds().get(0).viewer().canVoid()).isFalse();
    }

    @Test
    void aVoidIsRefusedOnceTheDealIsConfirmedPaidInFull_whichWritesNoReceipt() throws Exception {
        long ticketId = confirmedDeal();
        UserPrincipal issuer = issuer("issuer8-dr@glr.co.th");
        long r1 = rounds.createDraft(ticketId, null, salesActor).id();
        rounds.send(picked(r1), null, salesActor);
        rounds.forward(r1, warehouse);
        invoice(r1, "IV2611-0501", "1000.00", issuer);
        // confirmFinalPayment with nothing outstanding only walks the track to FULLY_PAID (no receipt): the state it leaves.
        jdbc.update("UPDATE sales.ticket SET payment_status = 'FULLY_PAID' WHERE ticket_id = :t", Map.of("t", ticketId));
        assertThat(refusal(() -> rounds.voidInvoice(r1, new DeliveryRequestDtos.VoidInvoiceRequest("ลูกค้าขอแก้ชื่อ"), issuer), HttpStatus.CONFLICT)
            .getMessage()).contains("ยืนยันรับชำระครบแล้ว");
    }

    @Test
    void account_readsSentRoundsOnlyAndActsOnNone_importIsPriceFree_andAManualReceiptWithTheSameNumberDoesNotBlockTheConfirm() throws Exception {
        long ticketId = confirmedDeal();
        jdbc.update("UPDATE sales.quotation SET total_amount = 79500 WHERE ticket_id = :t", Map.of("t", ticketId));
        EmployeeRepository employees = new EmployeeRepository(jdbc, new EmployeeReferenceRepository(jdbc),
            new EmployeeCodeGenerator(jdbc));
        long issuerId = createEmployee(employees, "ผู้ออกใบกำกับ สี่", "issuer4-dr@glr.co.th", "QC", "คิวซี", null);
        long importId = createEmployee(employees, "ฝ่ายนำเข้า ถือสิทธิ์", "import-dr@glr.co.th", "OPS", "ฝ่ายปฏิบัติการ", null);
        long accountId = createEmployee(employees, "บัญชี ดูอย่างเดียว", "acc-view-dr@glr.co.th", "AC", "บัญชี", null);
        jdbc.update("INSERT INTO hr.employee_grant (employee_id, capability) SELECT employee_id, 'ISSUE_TAX_INVOICE' FROM hr.employee WHERE employee_id IN (:a, :b) ON CONFLICT (employee_id, capability) WHERE revoked_at IS NULL DO NOTHING", Map.of("a", issuerId, "b", importId));
        UserPrincipal issuer = actor(issuerId, "employee");
        UserPrincipal importer = actor(importId, "import");
        UserPrincipal account = actor(accountId, "account");
        long rid = rounds.createDraft(ticketId, null, salesActor).id();
        rounds.send(picked(rid), null, salesActor);
        assertThat(rounds.list(ticketId, account).rounds()).as("sent: readable, no actions").singleElement()
            .satisfies(r -> assertThat(r.viewer().canEdit() || r.viewer().canIssue() || r.viewer().canReview()).isFalse());
        rounds.forward(rid, warehouse);
        rounds.attachTaxInvoice(rid, new MockMultipartFile("file", "IV2611-0050.pdf", "application/pdf",
            TaxInvoicePdfReaderTest.pdf("No. IV2611-0050", "Grand Total 1,000.00")), issuer);

        // The account person typed that number as a manual receipt already: the confirm records no money, so it passes.
        jdbc.update("""
            INSERT INTO sales.payment_receipt (ticket_id, kind, amount, currency, received_at, recorded_by, source, receipt_ref)
            VALUES (:t, 'DEPOSIT', 10, 'THB', now(), :u, 'MANUAL', 'IV2611-0050')
            """, Map.of("t", ticketId, "u", accountId));
        var confirm = new DeliveryRequestDtos.ConfirmInvoiceRequest("IV2611-0050", java.time.LocalDate.now(), new BigDecimal("1000.00"));
        rounds.confirmInvoice(rid, confirm, issuer);
        // The import role cannot issue even holding the grant: a Thai 403 on each act, and no issuer step.
        for (Runnable act : List.<Runnable>of(
            () -> rounds.confirmInvoice(rid, confirm, importer),
            () -> rounds.voidInvoice(rid, new DeliveryRequestDtos.VoidInvoiceRequest("x"), importer),
            () -> rounds.attachTaxInvoice(rid, new MockMultipartFile("file", "a.pdf", "application/pdf", new byte[] {1}), importer))) {
            assertThat(org.junit.jupiter.api.Assertions.assertThrows(th.co.glr.hr.common.ApiException.class, act::run).getMessage())
                .isEqualTo("บทบาทนำเข้าไม่สามารถออกใบกำกับได้");
        }
        // Nor does the grant open the rounds to import: it reads no deal, so the list is refused (price-free by construction).
        refusal(() -> rounds.list(ticketId, importer), HttpStatus.FORBIDDEN);
    }

    @Test
    void aDeliveryNeedsTheRoundsInvoice_warehouseRecordsIt_itIsLinkedToTheRound_andTheInvoiceCannotThenBeVoided() throws Exception {
        long ticketId = confirmedDeal();
        jdbc.update("UPDATE sales.ticket SET fulfillment_status = 'GOODS_RECEIVED' WHERE ticket_id = :t", Map.of("t", ticketId));
        // The goods-received EVENT is a permanent fact, even though it no longer gates a delivery.
        new TicketRepository(jdbc).addEvent(ticketId, salesActor.id(), "เจ้าของ", "GOODS_RECEIVED", null, null, null);
        EmployeeRepository employees = new EmployeeRepository(jdbc, new EmployeeReferenceRepository(jdbc),
            new EmployeeCodeGenerator(jdbc));
        long issuerId = createEmployee(employees, "ผู้ออกใบกำกับ สี่", "issuer4-dr@glr.co.th", "AC", "บัญชี", null);
        jdbc.update("INSERT INTO hr.employee_grant (employee_id, capability) SELECT employee_id, 'ISSUE_TAX_INVOICE' FROM hr.employee WHERE employee_id = :id ON CONFLICT (employee_id, capability) WHERE revoked_at IS NULL DO NOTHING", Map.of("id", issuerId));
        UserPrincipal issuer = actor(issuerId, "account");
        long rid = rounds.createDraft(ticketId, null, salesActor).id();
        rounds.send(picked(rid), null, salesActor);
        rounds.forward(rid, warehouse);
        var all = new th.co.glr.hr.ticket.RoundDeliveryRequest(null, true, null, "คุณลูกค้า", null, null);

        // Before the invoice both need a note; nothing is written without one.
        assertThat(refusal(() -> rounds.recordDelivery(rid, all, warehouse), HttpStatus.CONFLICT).getDetails())
            .containsEntry("code", "NO_INVOICE_NOTE_REQUIRED");
        // Request #141: the deal's owner cannot record at all, with or without a note.
        refusal(() -> rounds.recordDelivery(rid, all, salesActor), HttpStatus.FORBIDDEN);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM sales.delivery_record WHERE ticket_id = :t", Map.of("t", ticketId), Integer.class)).isZero();

        invoice(rid, "IV2611-0044", "1000", issuer);
        RoundDto confirmed = rounds.list(ticketId, warehouse).rounds().get(0);
        assertThat(confirmed.viewer().canRecordDelivery()).isTrue();
        var line = confirmed.lines().get(0);
        // A partial record by warehouse staff leaves the rest deliverable; more than the rest is refused.
        var one = new th.co.glr.hr.ticket.RoundDeliveryRequest(
            List.of(new th.co.glr.hr.ticket.RecordDeliveryRequest.Line(line.itemId(), BigDecimal.ONE)), null, null, null, null, null);
        RoundDto partial = rounds.recordDelivery(rid, one, warehouse);
        assertThat(partial.lines().get(0).deliveredQty()).isEqualByComparingTo("1");
        assertThat(partial.viewer().canRecordDelivery()).isTrue();
        var tooMany = new th.co.glr.hr.ticket.RoundDeliveryRequest(List.of(
            new th.co.glr.hr.ticket.RecordDeliveryRequest.Line(line.itemId(), line.coveredQty())), null, null, null, null, null);
        assertThat(refusal(() -> rounds.recordDelivery(rid, tooMany, warehouse), HttpStatus.CONFLICT).getDetails())
            .containsEntry("code", "ROUND_QTY_EXCEEDED");
        // The invoice cannot be voided once goods are recorded against it, and each record is linked to the round.
        assertThat(rounds.list(ticketId, issuer).rounds().get(0).viewer().canVoid()).isFalse();
        refusal(() -> rounds.voidInvoice(rid, new DeliveryRequestDtos.VoidInvoiceRequest("พิมพ์ผิด"), issuer), HttpStatus.CONFLICT);
        RoundDto done = rounds.recordDelivery(rid, all, warehouse);
        assertThat(done.collected().on()).as("a delivered round says its day").isNotNull();
        assertThat(done.collected().by()).as("not its recipient").isNull();
        assertThat(done.viewer().canRecordDelivery()).isFalse();
        assertThat(jdbc.queryForList("SELECT delivery_request_id FROM sales.delivery_record WHERE ticket_id = :t", Map.of("t", ticketId), Long.class))
            .containsOnly(rid).hasSize(2);
        assertThat(notices(salesActor.id(), "DELIVERY_RECORDED")).hasSize(2).anyMatch(m -> m.startsWith("ส่งของแล้ว 1 แผ่น"));
        refusal(() -> rounds.recordDelivery(rid, all, warehouse), HttpStatus.CONFLICT);
    }

    @Test
    void goodsSentWithoutTheRound_leaveItShownAsDelivered_andItsInvoiceCannotBeVoided() throws Exception {
        long ticketId = confirmedDeal();
        jdbc.update("UPDATE sales.ticket SET fulfillment_status = 'GOODS_RECEIVED' WHERE ticket_id = :t", Map.of("t", ticketId));
        new TicketRepository(jdbc).addEvent(ticketId, salesActor.id(), "เจ้าของ", "GOODS_RECEIVED", null, null, null);
        EmployeeRepository employees = new EmployeeRepository(jdbc, new EmployeeReferenceRepository(jdbc),
            new EmployeeCodeGenerator(jdbc));
        long issuerId = createEmployee(employees, "ผู้ออกใบกำกับ ห้า", "issuer5-dr@glr.co.th", "AC", "บัญชี", null);
        jdbc.update("INSERT INTO hr.employee_grant (employee_id, capability) SELECT employee_id, 'ISSUE_TAX_INVOICE' FROM hr.employee WHERE employee_id = :id ON CONFLICT (employee_id, capability) WHERE revoked_at IS NULL DO NOTHING", Map.of("id", issuerId));
        UserPrincipal issuer = actor(issuerId, "account");
        long rid = rounds.createDraft(ticketId, null, salesActor).id();
        rounds.send(picked(rid), null, salesActor);
        rounds.forward(rid, warehouse);
        invoice(rid, "IV2611-0055", "1000", issuer);
        assertThat(rounds.list(ticketId, salesActor).rounds().get(0).viewer().canRecordDelivery()).as("sales only reads").isFalse();
        assertThat(rounds.list(ticketId, warehouse).rounds().get(0).viewer().canRecordDelivery()).isTrue();

        // Everything goes out through the note path (no round named): the round must stop offering a record button.
        var lines = rounds.list(ticketId, salesActor).rounds().get(0).lines().stream()
            .map(l -> new th.co.glr.hr.ticket.RecordDeliveryRequest.Line(l.itemId(), l.coveredQty())).toList();
        ticketService.recordPartialDelivery(ticketId, new th.co.glr.hr.ticket.RecordDeliveryRequest(
            "WAREHOUSE", null, lines, null, null, null, "PO-9"), warehouse);
        RoundDto round = rounds.list(ticketId, issuer).rounds().get(0);
        assertThat(round.lines()).allMatch(l -> l.deliveredQty().compareTo(l.coveredQty()) == 0);
        assertThat(round.viewer().canRecordDelivery()).isFalse();
        assertThat(round.viewer().canVoid()).isFalse();
        assertThat(round.viewer().voidBlockedReason()).isNotBlank();
        refusal(() -> rounds.voidInvoice(rid, new DeliveryRequestDtos.VoidInvoiceRequest("พิมพ์ผิด"), issuer), HttpStatus.CONFLICT);
    }

    @Test
    void aRoundNotYetInvoicedCapsWhatIsRecordedAgainstIt_soASecondRecordBeyondItsCoverIsRefused() {
        long ticketId = confirmedDeal();
        jdbc.update("UPDATE sales.ticket SET fulfillment_status = 'GOODS_RECEIVED' WHERE ticket_id = :t", Map.of("t", ticketId));
        new TicketRepository(jdbc).addEvent(ticketId, salesActor.id(), "เจ้าของ", "GOODS_RECEIVED", null, null, null);
        long rid = rounds.createDraft(ticketId, null, salesActor).id();
        rounds.send(picked(rid), null, salesActor);
        // The round covers half of every line.
        jdbc.update("UPDATE sales.delivery_request_line SET qty = qty / 2 WHERE delivery_request_id = :id", Map.of("id", rid));
        var half = new th.co.glr.hr.ticket.RoundDeliveryRequest(null, true, null, null, null, "ส่งก่อน");
        rounds.recordDelivery(rid, half, warehouse);
        assertThat(refusal(() -> rounds.recordDelivery(rid, half, warehouse), HttpStatus.CONFLICT).getMessage()).isNotBlank();
        BigDecimal delivered = jdbc.queryForObject("SELECT SUM(qty_delivered) FROM sales.ticket_item WHERE ticket_id = :t",
            Map.of("t", ticketId), BigDecimal.class);
        BigDecimal covered = jdbc.queryForObject("SELECT SUM(qty) FROM sales.delivery_request_line WHERE delivery_request_id = :id",
            Map.of("id", rid), BigDecimal.class);
        assertThat(delivered).isEqualByComparingTo(covered);
    }

    @Test
    void theWarehouseManagerIsAlertedOnceAtSendAndAtInvoice_alsoWhenSheDidItHerself_andOthersHearAsBefore() throws Exception {
        UserPrincipal manager = plannerNamed("wh-alert-141@glr.co.th");
        UserPrincipal supportIssuer = issuer("issuer-alert-141@glr.co.th");
        java.util.function.BiFunction<Long, String, List<String>> titles = (id, type) -> jdbc.queryForList(
            "SELECT title FROM hr.notification WHERE employee_id = :e AND type = :t", Map.of("e", id, "t", type), String.class);
        java.util.function.Supplier<long[]> sent = () -> {
            long t = confirmedDeal();
            jdbc.update("UPDATE sales.ticket SET fulfillment_status = 'GOODS_RECEIVED' WHERE ticket_id = :t", Map.of("t", t));
            new TicketRepository(jdbc).addEvent(t, salesActor.id(), "เจ้าของ", "GOODS_RECEIVED", null, null, null);
            long rid = rounds.createDraft(t, null, salesActor).id();
            rounds.send(picked(rid), null, salesActor);
            return new long[] {t, rid};
        };

        // The moment sales sends: a bell and a link to the job on her list.
        long[] a = sent.get();
        assertThat(titles.apply(manager.id(), "DELIVERY_REQUEST_SENT")).contains("งานใหม่ในคิวรอส่ง · รอตรวจเอกสาร");
        int sentBefore = notices(manager.id(), "DELIVERY_REQUEST_SENT").size();
        String body = notices(manager.id(), "DELIVERY_REQUEST_SENT").get(sentBefore - 1);
        assertThat(body).contains("ฝ่ายขายส่งคำขอส่งของใหม่ งานเข้าคิวรอส่งแล้ว", "ลูกค้า:", "งาน:", "ฝ่ายขาย: คุณ", "รายการสินค้า:",
            "สิ่งที่ต้องทำต่อ: ตรวจเอกสาร แล้วออกใบกำกับภาษี หรือส่งต่อให้ Sales Support");
        assertThat(jdbc.queryForList("SELECT link FROM hr.notification WHERE employee_id = :e AND type = 'DELIVERY_REQUEST_SENT'",
            Map.of("e", manager.id()), String.class)).allMatch(l -> l.startsWith("/fulfilment?leg=out&q="));

        // Sales Support issues: she hears once, in her own words, and the general invoiced message is not added on top.
        rounds.forward(a[1], manager);
        invoice(a[1], "IV2612-AL1", "1000", supportIssuer);
        assertThat(titles.apply(manager.id(), "TAX_INVOICE_CONFIRMED")).containsExactly("ส่งของได้ · รอจัดรอบรถ");
        assertThat(notices(manager.id(), "TAX_INVOICE_CONFIRMED")).singleElement().asString()
            .contains("ออกใบกำกับภาษี IV2612-AL1 แล้ว ส่งของได้", "สิ่งที่ต้องทำต่อ: จัดรอบรถ");
        assertThat(jdbc.queryForObject("SELECT link FROM hr.notification WHERE employee_id = :e AND type = 'TAX_INVOICE_CONFIRMED'",
            Map.of("e", manager.id()), String.class)).contains("IV2612-AL1");
        // Everyone else keeps today's message and link.
        assertThat(notices(salesActor.id(), "TAX_INVOICE_CONFIRMED")).hasSize(1).allMatch(n -> n.contains("รายการสินค้าในคำขอนี้:"));
        assertThat(jdbc.queryForObject("SELECT link FROM hr.notification WHERE employee_id = :e AND type = 'TAX_INVOICE_CONFIRMED'",
            Map.of("e", salesActor.id()), String.class)).isEqualTo("/tickets/" + a[0] + "?tab=ship");
        assertThat(notices(supportIssuer.id(), "TAX_INVOICE_CONFIRMED")).isEmpty();

        // She issues one herself: still alerted, once.
        jdbc.update("INSERT INTO hr.employee_grant (employee_id, capability) VALUES (:id, 'ISSUE_TAX_INVOICE') ON CONFLICT (employee_id, capability) WHERE revoked_at IS NULL DO NOTHING",
            Map.of("id", manager.id()));
        long[] b = sent.get();
        rounds.forward(b[1], manager);
        invoice(b[1], "IV2612-AL2", "1000", manager);
        assertThat(notices(manager.id(), "TAX_INVOICE_CONFIRMED")).as("one per event, her own too").hasSize(2);

        // Customer pickup: the title says so and nothing asks for a round.
        long[] c = sent.get();
        rounds.forward(c[1], manager);
        jdbc.update("UPDATE sales.delivery_request SET ship_status = 'PICKUP_WAREHOUSE' WHERE delivery_request_id = :r", Map.of("r", c[1]));
        invoice(c[1], "IV2612-AL3", "1000", supportIssuer);
        assertThat(titles.apply(manager.id(), "TAX_INVOICE_CONFIRMED")).contains("ส่งของได้ · รอลูกค้ามารับ");
        assertThat(notices(manager.id(), "TAX_INVOICE_CONFIRMED").stream().filter(n -> n.contains("IV2612-AL3")).findFirst().orElseThrow())
            .contains("การรับสินค้า: รับเองที่โกดัง").doesNotContain("จัดรอบรถ");
    }

    @Test
    void forward_isNotRefusedWhenTheWarehousePersonIsTheOnlyIssuer() {
        long ticketId = confirmedDeal();
        jdbc.update("INSERT INTO hr.employee_grant (employee_id, capability) SELECT employee_id, 'ISSUE_TAX_INVOICE' FROM hr.employee WHERE employee_id = :id ON CONFLICT (employee_id, capability) WHERE revoked_at IS NULL DO NOTHING", Map.of("id", warehouseEmployeeId));
        long rid = rounds.createDraft(ticketId, null, salesActor).id();
        rounds.send(picked(rid), null, salesActor);
        assertThat(rounds.forward(rid, warehouse).status()).isEqualTo("FORWARDED");
        assertThat(notices(warehouseEmployeeId, "DELIVERY_REQUEST_FORWARDED")).as("the bell still leaves the actor out").isEmpty();
    }

    @Test
    void trip_isTheWarehouseManagersOnly_deliversWhatCanLeave_leavesTheDelayedAndBlockedOnes_andSalesSeesThePlan() throws Exception {
        EmployeeRepository employees = new EmployeeRepository(jdbc, new EmployeeReferenceRepository(jdbc),
            new EmployeeCodeGenerator(jdbc));
        UserPrincipal manager = actor(createEmployee(employees, "หัวหน้าคลัง รอบส่ง", "wh-mgr-trip@glr.co.th", "WH", "คลังสินค้า", "ผู้จัดการ"), "warehouse");
        UserPrincipal issuer = issuer("issuer-trip@glr.co.th");
        var trips = transactional(new th.co.glr.hr.deliverytrip.DeliveryTripService(new th.co.glr.hr.deliverytrip.DeliveryTripRepository(jdbc),
            rounds, new th.co.glr.hr.auth.EmployeeAuthRepository(jdbc), new NotificationRepository(jdbc, SalesNotificationMailer.NO_OP), transactionManager));
        long[] rid = new long[3];
        long[] ticket = new long[3];
        for (int i = 0; i < 3; i++) {
            ticket[i] = confirmedDeal();
            rid[i] = rounds.createDraft(ticket[i], null, salesActor).id();
            long draft = rid[i];
            if (i == 2) refusal(() -> rounds.update(draft, new UpdateRequest(null, null, null, TODAY.minusDays(1), null), salesActor), HttpStatus.BAD_REQUEST);
            if (i == 2) {
                rounds.update(draft, new UpdateRequest(null, null, null, TODAY.plusDays(3), null), salesActor);
                assertThat(rounds.update(draft, new UpdateRequest(null, "x", null), salesActor).requestedDate())
                    .as("a save without the date keeps it").isEqualTo(TODAY.plusDays(3));
                assertThat(rounds.update(draft, new UpdateRequest(null, null, null, null, true), salesActor).requestedDate()).isNull();
                rounds.update(draft, new UpdateRequest(null, null, null, TODAY.plusDays(3), null), salesActor);
            }
            rounds.send(picked(rid[i]), null, salesActor);
            rounds.forward(rid[i], warehouse);
            invoice(rid[i], "IV2611-9" + i, "1000", issuer);
        }

        assertThat(trips.home(manager).waiting()).extracting(r -> r.roundId()).contains(rid[0], rid[1], rid[2]);
        assertThat(trips.home(manager).waiting().get(0).requestedDate()).as("requested dates sort first").isEqualTo(TODAY.plusDays(3));
        assertThat(trips.home(warehouse).waiting()).as("every warehouse person reads the trips (spec 0023)")
            .extracting(r -> r.roundId()).contains(rid[0]);
        assertThat(trips.home(salesActor).waiting()).as("the sales team reads the outbound leg").extracting(r -> r.roundId()).contains(rid[0]);
        UserPrincipal importUser = actor(manager.id(), "import"); // import never sees the outbound leg (Ploy 11-27)
        refusal(() -> trips.home(importUser), HttpStatus.FORBIDDEN);
        UserPrincipal accountUser = actor(manager.id(), "account"); // account reads the outbound leg, read only (Ploy 2026-12-15)
        assertThat(trips.home(accountUser).waiting()).extracting(r -> r.roundId()).contains(rid[0]);
        var all = List.of(rid[0], rid[1], rid[2]);
        refusal(() -> trips.create(new th.co.glr.hr.deliverytrip.DeliveryTripDtos.TripRequest(TODAY.minusDays(1), "สายบางนา", null, null, null, all, null, null), manager),
            HttpStatus.BAD_REQUEST);
        var request = new th.co.glr.hr.deliverytrip.DeliveryTripDtos.TripRequest(TODAY.plusDays(1), "สายบางนา", "เช้า", null, null, all, null, null);
        refusal(() -> trips.create(request, importUser), HttpStatus.FORBIDDEN);
        refusal(() -> trips.create(request, salesActor), HttpStatus.FORBIDDEN);
        refusal(() -> trips.create(request, accountUser), HttpStatus.FORBIDDEN);
        var trip = trips.create(request, manager);
        assertThat(trips.home(manager).waiting()).extracting(r -> r.roundId()).doesNotContain(rid[0], rid[1], rid[2]);
        refusal(() -> trips.create(request, manager), HttpStatus.CONFLICT);
        assertThat(rounds.list(ticket[0], salesActor).rounds().get(0).trip()).satisfies(p -> {
            assertThat(p.state()).isEqualTo("PLANNED");
            assertThat(p.deliveryDate()).isEqualTo(TODAY.plusDays(1));
        });
        assertThat(notices(salesActor.id(), "DELIVERY_TRIP")).hasSize(3);

        // Spec 0023 p8: only the manager edits or cancels a trip; any warehouse person may delay a stop.
        var edit = new th.co.glr.hr.deliverytrip.DeliveryTripDtos.TripRequest(TODAY.plusDays(1), "สายบางนา", "บ่าย", null, null, null, null, null);
        refusal(() -> trips.update(trip.id(), edit, warehouse), HttpStatus.FORBIDDEN);
        refusal(() -> trips.cancel(trip.id(), warehouse), HttpStatus.FORBIDDEN);
        // An update without roundIds changes the fields only; any change tells sales once, not once per order (p7).
        trips.update(trip.id(), edit, manager);
        assertThat(trips.home(manager).trips().get(0).rounds()).hasSize(3);
        assertThat(notices(salesActor.id(), "DELIVERY_TRIP")).as("a slot change tells sales").hasSize(4);
        trips.update(trip.id(), new th.co.glr.hr.deliverytrip.DeliveryTripDtos.TripRequest(TODAY.plusDays(2), "สายบางนา", "บ่าย", null, null, null, null, null), manager);
        assertThat(notices(salesActor.id(), "DELIVERY_TRIP")).as("one notice for the date change, not one per order").hasSize(5);
        assertThat(rounds.detail(rid[0], manager).events()).extracting(e -> e.kind()).contains("TRIP_PLANNED", "TRIP_EDITED");
        trips.delay(trip.id(), rid[2], true, warehouse);
        assertThat(notices(salesActor.id(), "DELIVERY_TRIP")).as("เลื่อนส่ง reaches the sales owner").hasSize(6);
        assertThat(rounds.detail(rid[2], manager).events()).extracting(e -> e.kind()).contains("TRIP_DELAYED");
        assertThat(eventKinds(ticket[2])).as("and the job's history").contains("DELIVERY_TRIP_CHANGED");
        // Goods no longer gate a stop; what still leaves one behind is an order whose invoice was cancelled after planning.
        jdbc.update("UPDATE sales.delivery_request SET status = 'FORWARDED' WHERE delivery_request_id = :id", Map.of("id", rid[1]));
        var pressed = trips.deliver(trip.id(), manager);
        assertThat(pressed.results()).extracting(r -> r.roundId(), r -> r.delivered())
            .containsExactly(org.assertj.core.groups.Tuple.tuple(rid[0], true), org.assertj.core.groups.Tuple.tuple(rid[1], false));
        assertThat(pressed.results().get(1).reason()).isNotBlank();
        assertThat(pressed.trip().status()).as("a blocked order keeps the trip open").isEqualTo("OPEN");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM sales.delivery_record WHERE ticket_id IN (:a,:b)",
            Map.of("a", ticket[1], "b", ticket[2]), Integer.class)).isZero();
        assertThat(rounds.list(ticket[2], salesActor).rounds().get(0).trip().state()).isEqualTo("DELAYED");
        assertThat(trips.home(manager).waiting()).filteredOn(r -> r.roundId() == rid[2]).singleElement().matches(r -> r.delayed());
        refusal(() -> trips.cancel(trip.id(), manager), HttpStatus.CONFLICT);

        trips.delay(trip.id(), rid[1], true, manager);
        assertThat(trips.deliver(trip.id(), manager).trip().status()).isEqualTo("DONE");
        assertThat(trips.home(manager).waiting()).as("a delivered order leaves the queue")
            .extracting(r -> r.roundId()).doesNotContain(rid[0]);
        refusal(() -> trips.deliver(trip.id(), manager), HttpStatus.CONFLICT);
    }

    @Test
    void deliveryForm_groupsBySlotAndVehicle_tellsSalesAndOnlyAMatchedDriver_andCancelReachesTheOwner() throws Exception {
        List<Long> mailed = new java.util.ArrayList<>();
        List<Long> routed = new java.util.ArrayList<>();
        SalesNotificationMailer mailer = new SalesNotificationMailer() {
            @Override public void emailForRole(String role, List<Long> ids, String title, String message, String link) { }
            @Override public void emailForEmployee(long employeeId, String title, String message, String link) { routed.add(employeeId); }
            @Override public void emailForEmployeeOwnAddress(long employeeId, String title, String message, String link) { mailed.add(employeeId); }
        };
        EmployeeRepository employees = new EmployeeRepository(jdbc, new EmployeeReferenceRepository(jdbc),
            new EmployeeCodeGenerator(jdbc));
        UserPrincipal manager = actor(createEmployee(employees, "หัวหน้าคลัง ฟอร์ม", "wh-mgr-form@glr.co.th", "WH", "คลังสินค้า", "ผู้จัดการ"), "warehouse");
        long driver = createEmployee(employees, "ทดลอง ขับดี", "driver-form@glr.co.th", "SA", "ฝ่ายขาย", "Sales Support");
        long twinA = createEmployee(employees, "ชื่อซ้ำ ทดสอบ", "twin-a@glr.co.th", "SALES", "แผนกขาย", null);
        long twinB = createEmployee(employees, "ชื่อซ้ำ ทดสอบ", "twin-b@glr.co.th", "WH", "คลังสินค้า", null);
        UserPrincipal issuer = issuer("issuer-form@glr.co.th");
        var trips = transactional(new th.co.glr.hr.deliverytrip.DeliveryTripService(new th.co.glr.hr.deliverytrip.DeliveryTripRepository(jdbc),
            rounds, new th.co.glr.hr.auth.EmployeeAuthRepository(jdbc), new NotificationRepository(jdbc, mailer), transactionManager));
        long[] rid = new long[3];
        long[] ticket = new long[3];
        for (int i = 0; i < 3; i++) {
            ticket[i] = confirmedDeal();
            rid[i] = rounds.createDraft(ticket[i], null, salesActor).id();
            rounds.send(picked(rid[i]), null, salesActor);
            rounds.forward(rid[i], warehouse);
            invoice(rid[i], "IV2612-8" + i, "1000", issuer);
        }
        String pickup = "รถกระบะ (บริษัท)";
        java.util.function.BiFunction<Long, String, th.co.glr.hr.deliverytrip.DeliveryTripDtos.ScheduleRequest> form = (r, d) ->
            new th.co.glr.hr.deliverytrip.DeliveryTripDtos.ScheduleRequest(r, TODAY.plusDays(1), "เช้า", pickup, d);
        refusal(() -> trips.schedule(form.apply(rid[0], null), warehouse), HttpStatus.FORBIDDEN);
        refusal(() -> trips.schedule(new th.co.glr.hr.deliverytrip.DeliveryTripDtos.ScheduleRequest(rid[0], TODAY.plusDays(1),
            "เช้า", "รถบรรทุก", null), manager), HttpStatus.BAD_REQUEST);

        // A typed name that is exactly one employee (spaces, case and "คุณ" ignored) is told; sales always is.
        var first = trips.schedule(form.apply(rid[0], "คุณ ทดลอง  ขับดี"), manager);
        assertThat(first.vehicleType()).isEqualTo(pickup);
        assertThat(first.route()).as("the form has no สายส่ง").isNull();
        assertThat(rounds.detail(rid[0], manager).round().shipStatus()).isEqualTo("BY_ROUND");
        assertThat(notices(salesActor.id(), "DELIVERY_TRIP")).singleElement().asString().contains("เช้า", pickup);
        assertThat(jdbc.queryForList("SELECT link FROM hr.notification WHERE employee_id = :e AND type = 'DELIVERY_TRIP'",
            Map.of("e", driver), String.class)).as("a sales driver opens the trips tab, never a page the driver may not read")
            .containsExactly("/my-orders?leg=trips&trip=" + first.id());
        // Same date, slot and vehicle: the same trip.
        assertThat(trips.schedule(form.apply(rid[1], null), manager).id()).isEqualTo(first.id());
        // Another slot is another trip; a name two people share, or nobody has, is an outsourced driver: nobody else hears.
        var afternoon = trips.schedule(new th.co.glr.hr.deliverytrip.DeliveryTripDtos.ScheduleRequest(rid[2], TODAY.plusDays(1),
            "บ่าย", pickup, "ชื่อซ้ำ ทดสอบ"), manager);
        assertThat(afternoon.id()).isNotEqualTo(first.id());
        assertThat(notices(twinA, "DELIVERY_TRIP")).isEmpty();
        assertThat(notices(twinB, "DELIVERY_TRIP")).isEmpty();
        assertThat(notices(driver, "DELIVERY_TRIP")).as("the driver hears of each of their stops").hasSize(2);
        assertThat(notices(driver, "DELIVERY_TRIP")).as("the title leads the message, on its own line").allMatch(m -> m.startsWith("มีงานส่งสินค้าให้คุณขับ\n"));
        assertThat(mailed.stream().filter(id -> id == driver).count()).as("the matched driver is mailed once per notice, to their own address only").isEqualTo(2);
        assertThat(routed).as("a driver notice never takes the shared-box or manager routing").doesNotContain(driver);
        assertThat(mailed).as("an outsourced name, or one two people share, is mailed to nobody").doesNotContain(twinA, twinB);
        assertThat(notices(salesActor.id(), "DELIVERY_TRIP")).hasSize(3);

        // เอกสารอื่น ๆ: any warehouse person, per job on the trip.
        var withDocs = trips.setOtherDocs(first.id(), ticket[0], new th.co.glr.hr.deliverytrip.DeliveryTripDtos.OtherDocsRequest(" DO-001 "), warehouse);
        assertThat(withDocs.rounds()).filteredOn(r -> r.roundId() == rid[0]).singleElement().matches(r -> "DO-001".equals(r.otherDocs()));

        // ยกเลิกรอบรถนี้ reaches the sales owner and both histories.
        trips.cancel(afternoon.id(), manager);
        assertThat(notices(salesActor.id(), "DELIVERY_TRIP")).hasSize(4);
        assertThat(rounds.detail(rid[2], manager).events()).extracting(e -> e.kind()).contains("TRIP_PLANNED", "TRIP_CANCELLED");
        assertThat(eventKinds(ticket[2])).contains("DELIVERY_TRIP_CHANGED");
    }

    @Test
    void undoingADelivery_takesBackTheNewestRecordOnly_restoresTheDealAndTheStop_andRefusesWhereMoneyIsFinished() throws Exception {
        EmployeeRepository employees = new EmployeeRepository(jdbc, new EmployeeReferenceRepository(jdbc),
            new EmployeeCodeGenerator(jdbc));
        UserPrincipal manager = actor(createEmployee(employees, "หัวหน้าคลัง ยกเลิกส่ง", "wh-mgr-undo@glr.co.th", "WH", "คลังสินค้า", "ผู้จัดการ"), "warehouse");
        UserPrincipal issuer = issuer("issuer-undo@glr.co.th");
        var trips = transactional(new th.co.glr.hr.deliverytrip.DeliveryTripService(new th.co.glr.hr.deliverytrip.DeliveryTripRepository(jdbc),
            rounds, new th.co.glr.hr.auth.EmployeeAuthRepository(jdbc), new NotificationRepository(jdbc, SalesNotificationMailer.NO_OP), transactionManager));
        long t = confirmedDeal();
        jdbc.update("UPDATE sales.ticket SET fulfillment_status = 'GOODS_RECEIVED' WHERE ticket_id = :t", Map.of("t", t));
        new TicketRepository(jdbc).addEvent(t, salesActor.id(), "เจ้าของ", "GOODS_RECEIVED", null, null, null);
        long rid = rounds.createDraft(t, null, salesActor).id();
        rounds.send(picked(rid), null, salesActor);
        rounds.forward(rid, warehouse);
        invoice(rid, "IV2612-U1", "1000", issuer);
        var trip = trips.schedule(new th.co.glr.hr.deliverytrip.DeliveryTripDtos.ScheduleRequest(rid, TODAY.plusDays(1), "เช้า", "รถกระบะ (บริษัท)", null), manager);
        java.util.function.Supplier<String> fulfilment = () -> jdbc.queryForObject("SELECT fulfillment_status FROM sales.ticket WHERE ticket_id = :t", Map.of("t", t), String.class);
        java.util.function.Supplier<String> stage = () -> jdbc.queryForObject("SELECT sales_stage FROM sales.ticket WHERE ticket_id = :t", Map.of("t", t), String.class);
        java.util.function.Supplier<BigDecimal> delivered = () -> jdbc.queryForObject("SELECT SUM(qty_delivered) FROM sales.ticket_item WHERE ticket_id = :t", Map.of("t", t), BigDecimal.class);
        String stageBefore = stage.get();
        var line = rounds.list(t, manager).rounds().get(0).lines().get(0);
        rounds.recordDelivery(rid, new th.co.glr.hr.ticket.RoundDeliveryRequest(
            List.of(new th.co.glr.hr.ticket.RecordDeliveryRequest.Line(line.itemId(), BigDecimal.ONE)), null, null, "คุณหนึ่ง", null, null), manager);
        rounds.recordDelivery(rid, new th.co.glr.hr.ticket.RoundDeliveryRequest(null, true, null, "คุณสอง", null, null), manager);
        assertThat(fulfilment.get()).isEqualTo("FULLY_DELIVERED");
        assertThat(stage.get()).isEqualTo("DELIVERED");
        assertThat(jdbc.queryForObject("SELECT state FROM sales.delivery_trip_round WHERE delivery_trip_id = :i AND delivery_request_id = :r",
            Map.of("i", trip.id(), "r", rid), String.class)).isEqualTo("DELIVERED");

        // Only the manager takes a record back; sales, the CEO and other warehouse people get 403 and nothing moves.
        refusal(() -> rounds.undoLatestDelivery(rid, salesActor), HttpStatus.FORBIDDEN);
        refusal(() -> rounds.undoLatestDelivery(rid, warehouse), HttpStatus.FORBIDDEN);
        assertThat(rounds.latestDelivery(rid, manager).recipientName()).as("the newest record is the one an undo takes").isEqualTo("คุณสอง");

        // The rest goes first: quantities, fulfilment, stage and the stop come back; the first record stays.
        var undone = rounds.undoLatestDelivery(rid, manager);
        assertThat(fulfilment.get()).isEqualTo("PARTIALLY_DELIVERED");
        assertThat(stage.get()).isEqualTo(stageBefore);
        assertThat(delivered.get()).isEqualByComparingTo("1");
        assertThat(jdbc.queryForObject("SELECT state FROM sales.delivery_trip_round WHERE delivery_trip_id = :i AND delivery_request_id = :r",
            Map.of("i", trip.id(), "r", rid), String.class)).as("the stop no longer counts as delivered").isEqualTo("REMOVED");
        assertThat(undone.lines().get(0).deliveredQty()).isEqualByComparingTo("1");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM sales.delivery_record WHERE delivery_request_id = :r", Map.of("r", rid), Integer.class)).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM sales.delivery_record_undone WHERE delivery_request_id = :r AND undone_by = :u",
            Map.of("r", rid, "u", manager.id()), Integer.class)).as("what was undone is kept").isEqualTo(1);
        assertThat(rounds.detail(rid, manager).events()).anyMatch(e -> "DELIVERY_UNDONE".equals(e.kind()));
        assertThat(notices(salesActor.id(), "DELIVERY_STATUS_CHANGED")).isNotEmpty();
        // Back in the queue, not scheduled; a finished trip is not reopened.
        assertThat(trips.outbound("QUEUE", null, null, null, "date", "desc", null, null, manager).items())
            .extracting(i -> i.round().roundId()).contains(rid);

        // Then the first one: nothing delivered, the fulfilment before any record. A third undo has nothing to take back.
        rounds.undoLatestDelivery(rid, manager);
        assertThat(fulfilment.get()).isEqualTo("GOODS_RECEIVED");
        assertThat(delivered.get()).isEqualByComparingTo("0");
        refusal(() -> rounds.undoLatestDelivery(rid, manager), HttpStatus.CONFLICT);

        // Paid in full before delivery: recording the rest closes the deal by itself, and accounting has confirmed nothing, so the
        // undo is allowed, puts the stage back, and recording again closes it again. Payments stay as they are.
        String payment = jdbc.queryForObject("SELECT payment_status FROM sales.ticket WHERE ticket_id = :t", Map.of("t", t), String.class);
        jdbc.update("UPDATE sales.ticket SET payment_status = 'FULLY_PAID' WHERE ticket_id = :t", Map.of("t", t));
        var wholeRest = new th.co.glr.hr.ticket.RoundDeliveryRequest(null, true, null, "คุณพรีเพด", null, null);
        rounds.recordDelivery(rid, wholeRest, manager);
        assertThat(stage.get()).isEqualTo("CLOSED_PAID");
        // The newest record is not always the one that completed the deal (another request may have): a stale snapshot on it must not
        // win over the stage the automatic move to DELIVERED/CLOSED_PAID left.
        jdbc.update("UPDATE sales.delivery_record SET prev_sales_stage = 'ORDER_RECEIVED' WHERE delivery_request_id = :r AND delivery_id = (SELECT MAX(delivery_id) FROM sales.delivery_record WHERE delivery_request_id = :r)", Map.of("r", rid));
        rounds.undoLatestDelivery(rid, manager);
        assertThat(stage.get()).as("back to the stage before the record, not DELIVERED").isEqualTo(stageBefore);
        assertThat(fulfilment.get()).isEqualTo("GOODS_RECEIVED");
        assertThat(jdbc.queryForObject("SELECT payment_status FROM sales.ticket WHERE ticket_id = :t", Map.of("t", t), String.class)).isEqualTo("FULLY_PAID");
        rounds.recordDelivery(rid, wholeRest, manager);
        assertThat(stage.get()).as("recording again reaches CLOSED_PAID again").isEqualTo("CLOSED_PAID");
        rounds.undoLatestDelivery(rid, manager);
        jdbc.update("UPDATE sales.ticket SET payment_status = :p WHERE ticket_id = :t", Map.of("p", payment, "t", t));

        // Where money work is finished it refuses, naming who to ask: close confirmed by account, or a live commission.
        rounds.recordDelivery(rid, new th.co.glr.hr.ticket.RoundDeliveryRequest(null, true, null, "คุณสาม", null, null), manager);
        jdbc.update("UPDATE sales.ticket SET close_confirmed_at = now() WHERE ticket_id = :t", Map.of("t", t));
        assertThat(refusal(() -> rounds.undoLatestDelivery(rid, manager), HttpStatus.CONFLICT).getMessage()).contains("ฝ่ายบัญชี");
        jdbc.update("UPDATE sales.ticket SET close_confirmed_at = NULL WHERE ticket_id = :t", Map.of("t", t));
        long invoiceId = jdbc.queryForObject("INSERT INTO sales.invoice_details (invoice_number, invoice_date, gross_amount, evidence_provenance) VALUES ('UNDO-COMM-1', CURRENT_DATE, 1000.00, 'UAT_SEED') RETURNING invoice_id", Map.of(), Long.class);
        jdbc.update("""
            INSERT INTO sales.commission_record (invoice_id, source_ticket_id, sales_rep_id, submitted_by_id, kind, status, payroll_month, actual_received, commissionable_base)
            VALUES (:i, :t, :s, :s, 'SALE', 'SUBMITTED', date_trunc('month', CURRENT_DATE)::date, 1000.00, 1000.00)""",
            Map.of("i", invoiceId, "t", t, "s", salesActor.id()));
        assertThat(refusal(() -> rounds.undoLatestDelivery(rid, manager), HttpStatus.CONFLICT).getMessage()).contains("คอมมิชชัน");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM sales.delivery_record WHERE delivery_request_id = :r", Map.of("r", rid), Integer.class)).as("a refusal changes nothing").isEqualTo(1);
    }

    /** One deal, two sent and invoiced requests each covering half of the line. Returns {ticket, rid1, rid2}. */
    private long[] twoRequests(String tag) throws Exception {
        UserPrincipal issuer = issuer("issuer-" + tag.toLowerCase() + "@glr.co.th");
        long t = confirmedDeal();
        jdbc.update("UPDATE sales.ticket SET fulfillment_status = 'GOODS_RECEIVED' WHERE ticket_id = :t", Map.of("t", t));
        new TicketRepository(jdbc).addEvent(t, salesActor.id(), "เจ้าของ", "GOODS_RECEIVED", null, null, null);
        long r1 = rounds.createDraft(t, null, salesActor).id();
        rounds.send(picked(r1), null, salesActor);
        jdbc.update("UPDATE sales.delivery_request_line SET qty = qty / 2 WHERE delivery_request_id = :id", Map.of("id", r1));
        rounds.forward(r1, warehouse);
        invoice(r1, "IV2612-" + tag + r1, "400", issuer);
        long r2 = rounds.createDraft(t, null, salesActor).id();
        rounds.send(picked(r2), null, salesActor);
        rounds.forward(r2, warehouse);
        invoice(r2, "IV2612-" + tag + r2, "400", issuer);
        return new long[] {t, r1, r2};
    }

    @Test
    void undo_followsTheCurrentCompletionOnly_onARealTwoRequestDeal() throws Exception {
        UserPrincipal manager = plannerNamed("wh-mgr-141u2@glr.co.th");
        long[] d = twoRequests("U2");
        long t = d[0], r1 = d[1], r2 = d[2];
        java.util.function.Supplier<String> fulfilment = () -> jdbc.queryForObject("SELECT fulfillment_status FROM sales.ticket WHERE ticket_id = :t", Map.of("t", t), String.class);
        java.util.function.Supplier<String> stage = () -> jdbc.queryForObject("SELECT sales_stage FROM sales.ticket WHERE ticket_id = :t", Map.of("t", t), String.class);
        String stageBefore = stage.get();
        var all = new th.co.glr.hr.ticket.RoundDeliveryRequest(null, true, null, "คุณลูกค้า", null, null);
        rounds.recordDelivery(r1, all, manager);
        assertThat(fulfilment.get()).isEqualTo("PARTIALLY_DELIVERED");
        rounds.recordDelivery(r2, all, manager);
        assertThat(fulfilment.get()).isEqualTo("FULLY_DELIVERED");
        assertThat(stage.get()).isEqualTo("DELIVERED");

        // Undo the completing record, then the first one: with no record left the deal is NOT partly delivered (item 3), and the
        // stage is back where it was before the completion moved it.
        rounds.undoLatestDelivery(r2, manager);
        assertThat(fulfilment.get()).isEqualTo("PARTIALLY_DELIVERED");
        assertThat(stage.get()).isEqualTo(stageBefore);
        rounds.undoLatestDelivery(r1, manager);
        assertThat(fulfilment.get()).as("no record left: derived from the facts, not replayed from a snapshot").isEqualTo("GOODS_RECEIVED");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM sales.delivery_record WHERE ticket_id = :t", Map.of("t", t), Integer.class)).isZero();

        // The stage was moved by hand to DELIVERED before the goods left: the new completion makes no automatic move, so an undo
        // must leave it alone and not borrow the earlier (already undone) completion's event (item 5).
        jdbc.update("UPDATE sales.ticket SET sales_stage = 'DELIVERED' WHERE ticket_id = :t", Map.of("t", t));
        rounds.recordDelivery(r1, all, manager);
        rounds.recordDelivery(r2, all, manager);
        assertThat(fulfilment.get()).isEqualTo("FULLY_DELIVERED");
        rounds.undoLatestDelivery(r2, manager);
        assertThat(stage.get()).isEqualTo("DELIVERED");
        assertThat(fulfilment.get()).isEqualTo("PARTIALLY_DELIVERED");
    }

    @Test
    void undo_refusesADealThatAccountingClosedAfterTheDelivery_butUndoesOneClosedByTheDeliveryItself() throws Exception {
        UserPrincipal manager = plannerNamed("wh-mgr-141u3@glr.co.th");
        long[] d = twoRequests("U3");
        long t = d[0], r1 = d[1], r2 = d[2];
        var all = new th.co.glr.hr.ticket.RoundDeliveryRequest(null, true, null, "คุณลูกค้า", null, null);
        rounds.recordDelivery(r1, all, manager);
        rounds.recordDelivery(r2, all, manager);
        assertThat(jdbc.queryForObject("SELECT sales_stage FROM sales.ticket WHERE ticket_id = :t", Map.of("t", t), String.class)).isEqualTo("DELIVERED");
        // Days later accounting records the last payment: that is its own move to CLOSED_PAID (same automatic note), not the delivery's.
        var tickets = new TicketRepository(jdbc);
        jdbc.update("UPDATE sales.ticket SET payment_status = 'FULLY_PAID', sales_stage = 'CLOSED_PAID' WHERE ticket_id = :t", Map.of("t", t));
        tickets.addEvent(t, salesActor.id(), "บัญชี", "PAYMENT_RECORDED", null, null, "รับชำระงวดสุดท้าย");
        tickets.addEvent(t, salesActor.id(), "บัญชี", "STAGE_CHANGED", "DELIVERED", "CLOSED_PAID", TicketRepository.AUTO_STAGE_NOTE);
        assertThat(refusal(() -> rounds.undoLatestDelivery(r2, manager), HttpStatus.CONFLICT).getMessage()).contains("ไม่ได้ปิดอัตโนมัติ");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM sales.delivery_record WHERE ticket_id = :t", Map.of("t", t), Integer.class)).isEqualTo(2);
    }

    @Test
    void aSentRequestWithNoStatusOnAnOpenTrip_isInTheQueueWithItsTrip() throws Exception {
        UserPrincipal manager = plannerNamed("wh-mgr-141tr@glr.co.th");
        var trips = desk();
        long[] t = sentRound("IV2612-TR1", false);
        rounds.forward(t[1], warehouse);
        long trip = jdbc.queryForObject("INSERT INTO sales.delivery_trip (delivery_date, time_slot, status, created_by) VALUES (:d, 'เช้า', 'OPEN', :u) RETURNING delivery_trip_id",
            Map.of("d", TODAY.plusDays(2), "u", manager.id()), Long.class);
        jdbc.update("INSERT INTO sales.delivery_trip_round (delivery_trip_id, delivery_request_id, state) VALUES (:t, :r, 'PLANNED')", Map.of("t", trip, "r", t[1]));
        assertThat(jdbc.queryForObject("SELECT ship_status FROM sales.delivery_request WHERE delivery_request_id = :r", Map.of("r", t[1]), String.class)).isNull();
        var item = trips.outbound("ALL", null, null, null, "date", "desc", null, null, manager).items().stream()
            .filter(i -> i.round().roundId() == t[1]).findFirst().orElseThrow();
        assertThat(item.group()).isEqualTo("QUEUE");
        assertThat(item.tripId()).isEqualTo(trip);
        assertThat(item.tripDate()).isEqualTo(TODAY.plusDays(2));
    }

    /** Desk walk of v2.59.0 (F6, F7, F3): recorded in full before its invoice it shows as delivered with its day and no "ยังไม่ระบุสถานะ";
     * the issue alert then says nothing is left; a document correction shows its reason on the row. */
    @Test
    void recordedInFullBeforeItsInvoice_isDelivered_theIssueAlertSaysNothingLeft_andACorrectionShowsItsReason() throws Exception {
        UserPrincipal manager = plannerNamed("wh-mgr-141f6@glr.co.th");
        UserPrincipal supportIssuer = issuer("issuer-141f6@glr.co.th");
        var trips = desk();
        long[] t = sentRound("IV2612-F6", false);
        rounds.recordDelivery(t[1], new th.co.glr.hr.ticket.RoundDeliveryRequest(null, true, null, "คุณลูกค้า", null, "ส่งก่อนออกใบกำกับ"), manager);
        java.util.function.Supplier<th.co.glr.hr.deliverytrip.DeliveryTripDtos.OutboundItem> row = () -> trips.outbound("ALL", null, null, null, "date", "desc", null, null, manager)
            .items().stream().filter(i -> i.round().roundId() == t[1]).findFirst().orElseThrow();
        assertThat(row.get().group()).isEqualTo("DELIVERED");
        assertThat(row.get().day()).isEqualTo(TODAY);
        assertThat(row.get().statusLabel()).isEqualTo("ส่งมอบสินค้าเรียบร้อย");
        assertThat(row.get().hasRecord()).isTrue();

        rounds.forward(t[1], manager);
        invoice(t[1], "IV2612-F6", "1000", supportIssuer);
        assertThat(jdbc.queryForList("SELECT title FROM hr.notification WHERE employee_id = :e AND type = 'TAX_INVOICE_CONFIRMED'",
            Map.of("e", manager.id()), String.class)).containsExactly("ออกใบกำกับแล้ว · ส่งสินค้าครบแล้ว");
        assertThat(notices(manager.id(), "TAX_INVOICE_CONFIRMED")).singleElement().asString()
            .contains("ส่งสินค้าครบแล้ว").doesNotContain("สิ่งที่ต้องทำต่อ").doesNotContain("จัดรอบรถ");

        rounds.setShipStatus(t[1], new DeliveryRequestDtos.ShipStatusRequest("DOC_CORRECTED", "ใบกำกับสะกดชื่อลูกค้าผิด", null), manager);
        var corrected = row.get();
        assertThat(corrected.group()).as("a note after delivery keeps the row in ส่งแล้ว").isEqualTo("DELIVERED");
        assertThat(corrected.correctionReason()).isEqualTo("ใบกำกับสะกดชื่อลูกค้าผิด");
    }

    @Test
    void theManagerWithoutTheGrant_readsTheWarehouseViewOfASendBack_andIsToldWhatToDoWithoutTheAmountLeft() throws Exception {
        UserPrincipal manager = plannerNamed("wh-mgr-141v@glr.co.th");
        UserPrincipal issuer = issuer("issuer-141v@glr.co.th");
        long[] t = sentRound("IV2612-V1", false);
        long buyer = customerNamed("บริษัท ผู้ซื้อ ทดสอบ จำกัด", "0100000000999");
        jdbc.update("UPDATE sales.delivery_request SET invoice_customer_id = :c, invoice_customer_source = 'DEAL' WHERE delivery_request_id = :r", Map.of("c", buyer, "r", t[1]));
        rounds.forward(t[1], warehouse);
        // Over the order: the issuer is told what is left, the manager is not (it is a money figure) but is told what to do.
        rounds.attachTaxInvoice(t[1], new MockMultipartFile("file", "v1.pdf", "application/pdf", TaxInvoicePdfReaderTest.pdf("No. IV2612-V1", "Grand Total 99999999")), issuer);
        var over = new DeliveryRequestDtos.ConfirmInvoiceRequest("IV2612-V1", java.time.LocalDate.now(), new BigDecimal("99999999"));
        String forIssuer = refusal(() -> rounds.confirmInvoice(t[1], over, issuer), HttpStatus.BAD_REQUEST).getMessage();
        String forManager = refusal(() -> rounds.confirmInvoice(t[1], over, manager), HttpStatus.BAD_REQUEST).getMessage();
        assertThat(forIssuer).contains("ไม่เกิน ฿");
        assertThat(forManager).doesNotContain("฿").contains("กรุณาตรวจยอด");
        // The send back answers each reader in their own view: the issuer's carries the buyer's tax id, the manager's does not.
        assertThat(rounds.list(t[0], issuer).rounds().get(0).taxId()).isEqualTo("0100000000999");
        RoundDto back = rounds.sendBackForwarded(t[1], new DeliveryRequestDtos.IssuerReturnRequest("ยอดไม่ตรง"), manager);
        assertThat(back.status()).isEqualTo("RETURNED");
        assertThat(back.taxId()).isNull();
        assertThat(back.branch()).isNull();
    }

    @Test
    void damagedGoodsAndADocumentCorrection_areNotesOnADeliveredRequest_notAReturnToTheQueue() throws Exception {
        UserPrincipal manager = plannerNamed("wh-mgr-141d@glr.co.th");
        var trips = desk();
        long[] t = sentRound("IV2612-D1", true);
        rounds.recordDelivery(t[1], new th.co.glr.hr.ticket.RoundDeliveryRequest(null, true, null, "คุณลูกค้า", null, null), manager);
        java.util.function.Supplier<th.co.glr.hr.deliverytrip.DeliveryTripDtos.OutboundItem> row = () -> trips.outbound("ALL", "IV2612-D1", null, null, "date", "desc", null, null, manager).items().get(0);
        assertThat(row.get().group()).isEqualTo("DELIVERED");
        assertThat(rounds.setShipStatus(t[1], new DeliveryRequestDtos.ShipStatusRequest("DAMAGED", null, "กล่องแตก"), manager).shipStatus()).isEqualTo("DAMAGED");
        assertThat(row.get().group()).as("still ส่งแล้ว").isEqualTo("DELIVERED");
        assertThat(row.get().hasRecord()).isTrue();
        assertThat(rounds.setShipStatus(t[1], new DeliveryRequestDtos.ShipStatusRequest("DOC_CORRECTED", "แก้ที่อยู่ในใบกำกับ", null), manager).shipStatus()).isEqualTo("DOC_CORRECTED");
        assertThat(row.get().group()).isEqualTo("DELIVERED");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM sales.delivery_record WHERE delivery_request_id = :r", Map.of("r", t[1]), Integer.class)).isEqualTo(1);
        // A real return to the queue still needs the undo.
        refusal(() -> rounds.setShipStatus(t[1], new DeliveryRequestDtos.ShipStatusRequest("BY_ROUND", null, null), manager), HttpStatus.CONFLICT);
    }

    @Test
    void aCancelledRequest_isInNeitherGroup_andLeavesHomeAndTheBadge() throws Exception {
        EmployeeRepository employees = new EmployeeRepository(jdbc, new EmployeeReferenceRepository(jdbc),
            new EmployeeCodeGenerator(jdbc));
        UserPrincipal manager = actor(createEmployee(employees, "หัวหน้าคลัง ยกเลิกงาน", "wh-mgr-cancel@glr.co.th", "WH", "คลังสินค้า", "ผู้จัดการ"), "warehouse");
        UserPrincipal issuer = issuer("issuer-cancel@glr.co.th");
        var trips = transactional(new th.co.glr.hr.deliverytrip.DeliveryTripService(new th.co.glr.hr.deliverytrip.DeliveryTripRepository(jdbc),
            rounds, new th.co.glr.hr.auth.EmployeeAuthRepository(jdbc), new NotificationRepository(jdbc, SalesNotificationMailer.NO_OP), transactionManager));
        long t = confirmedDeal();
        jdbc.update("UPDATE sales.ticket SET fulfillment_status = 'GOODS_RECEIVED' WHERE ticket_id = :t", Map.of("t", t));
        new TicketRepository(jdbc).addEvent(t, salesActor.id(), "เจ้าของ", "GOODS_RECEIVED", null, null, null);
        long rid = rounds.createDraft(t, null, salesActor).id();
        rounds.send(picked(rid), null, salesActor);
        rounds.forward(rid, warehouse);
        invoice(rid, "IV2612-C1", "1000", issuer);
        var before = trips.outbound("ALL", "IV2612-C1", null, null, "date", "desc", null, null, manager);
        assertThat(before.counts().queue()).isEqualTo(1);
        rounds.setShipStatus(rid, new DeliveryRequestDtos.ShipStatusRequest("CANCELLED", "ลูกค้ายกเลิกคำสั่งซื้อ", null), manager);
        var after = trips.outbound("ALL", "IV2612-C1", null, null, "date", "desc", null, null, manager);
        assertThat(after.counts()).as("only under ทั้งหมด").isEqualTo(new th.co.glr.hr.deliverytrip.DeliveryTripDtos.Counts(1, 0, 0));
        assertThat(after.items()).singleElement().matches(i -> "CANCELLED".equals(i.group()));
        assertThat(trips.outbound("QUEUE", "IV2612-C1", null, null, "date", "desc", null, null, manager).items()).isEmpty();
        assertThat(trips.home(manager).waiting()).extracting(r -> r.roundId()).doesNotContain(rid);
        var home = trips.home(manager);
        assertThat(home.toCheck().size() + home.toInvoice().size() + home.waiting().size() + home.pickups().size())
            .as("the badge counts the queue").isEqualTo(trips.outbound("QUEUE", null, null, null, "date", "desc", null, null, manager).total());
        // She can still move it to another status, which puts it back in the queue.
        rounds.setShipStatus(rid, new DeliveryRequestDtos.ShipStatusRequest("BY_ROUND", null, null), manager);
        assertThat(trips.outbound("QUEUE", "IV2612-C1", null, null, "date", "desc", null, null, manager).items()).hasSize(1);
    }

    @Test
    void aTripClosesWhenItsLastStopIsDeliveredOnTheJobPage_andADelayedStopRescheduledLeavesNoOpenTrip() throws Exception {
        EmployeeRepository employees = new EmployeeRepository(jdbc, new EmployeeReferenceRepository(jdbc),
            new EmployeeCodeGenerator(jdbc));
        UserPrincipal manager = actor(createEmployee(employees, "หัวหน้าคลัง ปิดรอบ", "wh-mgr-close@glr.co.th", "WH", "คลังสินค้า", "ผู้จัดการ"), "warehouse");
        UserPrincipal issuer = issuer("issuer-close@glr.co.th");
        var trips = transactional(new th.co.glr.hr.deliverytrip.DeliveryTripService(new th.co.glr.hr.deliverytrip.DeliveryTripRepository(jdbc),
            rounds, new th.co.glr.hr.auth.EmployeeAuthRepository(jdbc), new NotificationRepository(jdbc, SalesNotificationMailer.NO_OP), transactionManager));
        long[] ticket = new long[3];
        long[] rid = new long[3];
        for (int i = 0; i < 3; i++) {
            ticket[i] = confirmedDeal();
            jdbc.update("UPDATE sales.ticket SET fulfillment_status = 'GOODS_RECEIVED' WHERE ticket_id = :t", Map.of("t", ticket[i]));
            new TicketRepository(jdbc).addEvent(ticket[i], salesActor.id(), "เจ้าของ", "GOODS_RECEIVED", null, null, null);
            rid[i] = rounds.createDraft(ticket[i], null, salesActor).id();
            rounds.send(picked(rid[i]), null, salesActor);
            rounds.forward(rid[i], warehouse);
            invoice(rid[i], "IV2612-7" + i, "1000", issuer);
        }
        String vehicle = "รถกระบะ (บริษัท)";
        var day1 = trips.schedule(new th.co.glr.hr.deliverytrip.DeliveryTripDtos.ScheduleRequest(rid[0], TODAY.plusDays(1), "เช้า", vehicle, null), manager);
        var day2 = trips.schedule(new th.co.glr.hr.deliverytrip.DeliveryTripDtos.ScheduleRequest(rid[1], TODAY.plusDays(2), "เช้า", vehicle, null), manager);
        java.util.function.Function<Long, String> status = id -> jdbc.queryForObject("SELECT status FROM sales.delivery_trip WHERE delivery_trip_id = :i", Map.of("i", id), String.class);

        // Recording the whole request on the job page marks its row on the trip and finishes a trip with nothing left (p11).
        var all = new th.co.glr.hr.ticket.RoundDeliveryRequest(null, true, null, "คุณลูกค้า", null, null);
        rounds.recordDelivery(rid[0], all, manager);
        assertThat(status.apply(day1.id())).isEqualTo("DONE");
        assertThat(jdbc.queryForObject("SELECT state FROM sales.delivery_trip_round WHERE delivery_trip_id = :i AND delivery_request_id = :r",
            Map.of("i", day1.id(), "r", rid[0]), String.class)).isEqualTo("DELIVERED");
        assertThat(rounds.list(ticket[0], salesActor).rounds().get(0).trip().state()).isEqualTo("DELIVERED");

        // A stop delayed off the only stop of its trip leaves that trip open; rescheduling it closes the old one.
        trips.delay(day2.id(), rid[1], true, warehouse);
        assertThat(status.apply(day2.id())).isEqualTo("OPEN");
        var moved = trips.schedule(new th.co.glr.hr.deliverytrip.DeliveryTripDtos.ScheduleRequest(rid[1], TODAY.plusDays(3), "บ่าย", vehicle, null), manager);
        assertThat(status.apply(day2.id())).as("no empty trip stays open").isEqualTo("CANCELLED");
        assertThat(status.apply(moved.id())).isEqualTo("OPEN");
        // A trip may not be emptied by an edit; ยกเลิกรอบรถนี้ is the way.
        refusal(() -> trips.update(moved.id(), new th.co.glr.hr.deliverytrip.DeliveryTripDtos.TripRequest(TODAY.plusDays(3), null, "บ่าย", null, null, List.of(), vehicle, null), manager),
            HttpStatus.BAD_REQUEST);

        // ส่งของแล้ว on the trip: a stop with nothing left becomes ส่งมอบสินค้าเรียบร้อย, with its history event and no second notice;
        // a status the warehouse chose for another reason (here damaged goods, remark kept) stays.
        trips.schedule(new th.co.glr.hr.deliverytrip.DeliveryTripDtos.ScheduleRequest(rid[2], TODAY.plusDays(3), "บ่าย", vehicle, null), manager);
        jdbc.update("UPDATE sales.delivery_request SET ship_status = 'DAMAGED', ship_remark = 'กล่องแตก' WHERE delivery_request_id = :r", Map.of("r", rid[2]));
        int noticesBefore = notices(salesActor.id(), "DELIVERY_TRIP").size();
        trips.deliver(moved.id(), manager);
        assertThat(status.apply(moved.id())).isEqualTo("DONE");
        assertThat(rounds.detail(rid[1], manager).round().shipStatus()).isEqualTo("DELIVERED");
        assertThat(rounds.detail(rid[1], manager).events()).filteredOn(e -> "STATUS_SET".equals(e.kind()) && "DELIVERED".equals(e.shipStatus()))
            .singleElement().matches(e -> manager.name().equals(e.actorName()));
        assertThat(rounds.detail(rid[2], manager).round().shipStatus()).isEqualTo("DAMAGED");
        assertThat(rounds.detail(rid[2], manager).round().shipRemark()).isEqualTo("กล่องแตก");
        assertThat(notices(salesActor.id(), "DELIVERY_TRIP")).hasSize(noticesBefore);
    }

    @Test
    void outbound_keepsEveryUndeliveredRequestInTheQueue_movesItToDeliveredOnlyWhenRecorded_followsSearchAndDates_andIsReadByTheOutboundReadersOnly() throws Exception {
        EmployeeRepository employees = new EmployeeRepository(jdbc, new EmployeeReferenceRepository(jdbc),
            new EmployeeCodeGenerator(jdbc));
        UserPrincipal manager = actor(createEmployee(employees, "หัวหน้าคลัง ส่งออก", "wh-mgr-outbound@glr.co.th", "WH", "คลังสินค้า", "ผู้จัดการ"), "warehouse");
        UserPrincipal issuer = issuer("issuer-outbound@glr.co.th");
        var trips = transactional(new th.co.glr.hr.deliverytrip.DeliveryTripService(new th.co.glr.hr.deliverytrip.DeliveryTripRepository(jdbc),
            rounds, new th.co.glr.hr.auth.EmployeeAuthRepository(jdbc), new NotificationRepository(jdbc, SalesNotificationMailer.NO_OP), transactionManager));
        // A waits for its invoice; B is invoiced, ตามรอบรถ and on no trip.
        long ticketA = confirmedDeal();
        jdbc.update("UPDATE sales.ticket SET fulfillment_status = 'GOODS_RECEIVED' WHERE ticket_id = :t", Map.of("t", ticketA));
        new TicketRepository(jdbc).addEvent(ticketA, salesActor.id(), "เจ้าของ", "GOODS_RECEIVED", null, null, null);
        long ridA = rounds.createDraft(ticketA, null, salesActor).id();
        rounds.send(picked(ridA), null, salesActor);
        rounds.forward(ridA, warehouse);
        long ticket = confirmedDeal();
        jdbc.update("UPDATE sales.ticket SET fulfillment_status = 'GOODS_RECEIVED' WHERE ticket_id = :t", Map.of("t", ticket));
        new TicketRepository(jdbc).addEvent(ticket, salesActor.id(), "เจ้าของ", "GOODS_RECEIVED", null, null, null);
        long rid = rounds.createDraft(ticket, null, salesActor).id();
        rounds.send(picked(rid), null, salesActor);
        rounds.forward(rid, warehouse);
        invoice(rid, "IV2612-OB1", "1000", issuer);
        rounds.setShipStatus(rid, new DeliveryRequestDtos.ShipStatusRequest("BY_ROUND", null, null), manager);
        String q = "IV2612-OB1";
        java.util.function.BiFunction<String, String, th.co.glr.hr.deliverytrip.DeliveryTripDtos.Outbound> view =
            (v, search) -> trips.outbound(v, search, null, null, "date", "desc", null, null, manager);

        var all = view.apply("ALL", null);
        assertThat(all.items()).extracting(i -> i.round().roundId()).containsExactlyInAnyOrder(ridA, rid);
        assertThat(all.items()).extracting(i -> i.group()).containsOnly("QUEUE");
        assertThat(all.counts()).isEqualTo(new th.co.glr.hr.deliverytrip.DeliveryTripDtos.Counts(2, 2, 0));
        assertThat(all.total()).isEqualTo(2);
        var queue = view.apply("QUEUE", q);
        assertThat(queue.items()).singleElement().satisfies(i -> {
            assertThat(i.round().roundId()).isEqualTo(rid);
            assertThat(i.group()).isEqualTo("QUEUE");
            assertThat(i.tripId()).isNull();
            assertThat(i.statusGroup()).isEqualTo("QUEUE");
        });
        assertThat(queue.counts()).as("the counts follow the search").isEqualTo(new th.co.glr.hr.deliverytrip.DeliveryTripDtos.Counts(1, 1, 0));
        assertThat(view.apply("DELIVERED", q).items()).isEmpty();
        // Paging: the total is the chosen view, the counts stay over the whole filtered set.
        var firstPage = trips.outbound("ALL", null, null, null, "date", "desc", 0, 1, manager);
        assertThat(firstPage.items()).hasSize(1);
        assertThat(firstPage.total()).isEqualTo(2);
        assertThat(firstPage.counts().all()).isEqualTo(2);
        assertThat(trips.outbound("DELIVERED", null, null, null, "date", "desc", 0, 1, manager).total()).isZero();
        String buyer = queue.items().get(0).round().customerName();

        // A trip does not move it: still QUEUE, now with its trip date and slot; the date range reads the trip's day.
        var trip = trips.schedule(new th.co.glr.hr.deliverytrip.DeliveryTripDtos.ScheduleRequest(rid, TODAY.plusDays(1), "เช้า", "รถกระบะ (บริษัท)", null), manager);
        var onTrip = view.apply("QUEUE", q);
        assertThat(onTrip.items()).singleElement().satisfies(i -> {
            assertThat(i.group()).isEqualTo("QUEUE");
            assertThat(i.tripId()).isEqualTo(trip.id());
            assertThat(i.tripDate()).isEqualTo(TODAY.plusDays(1));
            assertThat(i.tripSlot()).isEqualTo("เช้า");
            assertThat(i.tripVehicleType()).isEqualTo("รถกระบะ (บริษัท)");
            assertThat(i.day()).isEqualTo(TODAY.plusDays(1));
        });
        assertThat(trips.outbound("ALL", q, TODAY.plusDays(5), TODAY.plusDays(9), "date", "desc", null, null, manager).counts())
            .as("the range cuts the queue on its day too").isEqualTo(new th.co.glr.hr.deliverytrip.DeliveryTripDtos.Counts(0, 0, 0));
        assertThat(trips.outbound("QUEUE", q, TODAY, TODAY.plusDays(2), "date", "desc", null, null, manager).items()).hasSize(1);
        assertThat(view.apply("ALL", "ไม่มีใครชื่อนี้").counts().all()).isZero();

        // Only her record moves it: DELIVERED with who and when.
        rounds.recordDelivery(rid, new th.co.glr.hr.ticket.RoundDeliveryRequest(null, true, null, "คุณลูกค้า", null, null), manager);
        var delivered = view.apply("DELIVERED", q);
        assertThat(delivered.items()).singleElement().satisfies(i -> {
            assertThat(i.group()).isEqualTo("DELIVERED");
            assertThat(i.day()).isEqualTo(TODAY);
            assertThat(i.recordedOn()).isEqualTo(TODAY);
            assertThat(i.recordedSource()).isEqualTo("RECORDED");
            assertThat(i.round().customerName()).as("the invoice's name, read without a lookup, is the buyer the queue row showed").isEqualTo(buyer);
        });
        assertThat(delivered.counts()).isEqualTo(new th.co.glr.hr.deliverytrip.DeliveryTripDtos.Counts(1, 0, 1));
        assertThat(view.apply("QUEUE", null).items()).extracting(i -> i.round().roundId()).containsExactly(ridA);
        assertThat(trips.outbound("ALL", q, TODAY.plusDays(5), TODAY.plusDays(9), "date", "desc", null, null, manager).counts())
            .as("the range moves both groups").isEqualTo(new th.co.glr.hr.deliverytrip.DeliveryTripDtos.Counts(0, 0, 0));

        // Older delivery: gone from a recent range, back when the dates reach it.
        jdbc.update("UPDATE sales.delivery_record SET delivered_at = now() - interval '40 days' WHERE delivery_request_id = :r", Map.of("r", rid));
        assertThat(trips.outbound("DELIVERED", q, TODAY.minusDays(10), null, "date", "desc", null, null, manager).items()).isEmpty();
        assertThat(trips.outbound("DELIVERED", q, TODAY.minusDays(60), null, "date", "desc", null, null, manager).items()).hasSize(1);

        // Request #141: an imported request with no item lines has no quantity to count. It is finished only by a DELIVERED
        // status or a delivered stop, so a BY_ROUND one is still work, on a trip it is ON_TRIP, and an imported DELIVERED stays.
        long[] bare = new long[3];
        String[] numbers = {"IV2612-OB2", "IV2612-OB3", "IV2612-OB4"};
        for (int i = 0; i < 3; i++) {
            long t = confirmedDeal();
            jdbc.update("UPDATE sales.ticket SET fulfillment_status = 'GOODS_RECEIVED' WHERE ticket_id = :t", Map.of("t", t));
            new TicketRepository(jdbc).addEvent(t, salesActor.id(), "เจ้าของ", "GOODS_RECEIVED", null, null, null);
            bare[i] = rounds.createDraft(t, null, salesActor).id();
            rounds.send(picked(bare[i]), null, salesActor);
            rounds.forward(bare[i], manager);
            invoice(bare[i], numbers[i], "1000", issuer);
            jdbc.update("DELETE FROM sales.delivery_request_line WHERE delivery_request_id = :r", Map.of("r", bare[i]));
        }
        jdbc.update("UPDATE sales.delivery_request SET invoice_date = CURRENT_DATE WHERE delivery_request_id = :r", Map.of("r", bare[1]));
        // The manager sets ส่งมอบสินค้าเรียบร้อย by hand on a request with no lines: nothing to record, so it is accepted and finishes it.
        rounds.setShipStatus(bare[1], new DeliveryRequestDtos.ShipStatusRequest("DELIVERED", null, null), manager);
        assertThat(view.apply("DELIVERED", numbers[1]).items()).as("imported and delivered stays in ส่งแล้ว").hasSize(1);
        jdbc.update("UPDATE sales.delivery_request SET ship_status = 'BY_ROUND' WHERE delivery_request_id = :r", Map.of("r", bare[0]));
        assertThat(view.apply("QUEUE", numbers[0]).items()).as("no lines, not delivered: still in the queue").extracting(i -> i.round().roundId()).containsExactly(bare[0]);
        assertThat(trips.home(manager).waiting()).extracting(r -> r.roundId()).contains(bare[0]);
        var bareTrip = trips.schedule(new th.co.glr.hr.deliverytrip.DeliveryTripDtos.ScheduleRequest(bare[0], TODAY, "เช้า", "รถกระบะ (บริษัท)", null), manager);
        assertThat(view.apply("QUEUE", numbers[0]).items()).as("on a trip, still queued").extracting(i -> i.tripId() != null).containsExactly(true);
        assertThat(trips.deliver(bareTrip.id(), manager).results()).allMatch(r -> r.delivered());
        assertThat(view.apply("DELIVERED", numbers[0]).items()).as("ส่งของแล้ว on the trip finishes it with no quantities").hasSize(1);
        assertThat(jdbc.queryForObject("SELECT ship_status FROM sales.delivery_request WHERE delivery_request_id = :r",
            Map.of("r", bare[0]), String.class)).isEqualTo("DELIVERED");
        // ลูกค้ารับของแล้ว records no quantities for it, and does not fail for lack of lines.
        jdbc.update("UPDATE sales.delivery_request SET invoice_date = CURRENT_DATE WHERE delivery_request_id = :r", Map.of("r", bare[2]));
        refusal(() -> rounds.recordDelivery(bare[2], new th.co.glr.hr.ticket.RoundDeliveryRequest(null, true, null, "คุณลูกค้า", null, null), salesActor), HttpStatus.FORBIDDEN); // a rep may not finish a request with no lines
        rounds.recordDelivery(bare[2], new th.co.glr.hr.ticket.RoundDeliveryRequest(null, true, null, "คุณลูกค้า", null, null), manager);
        assertThat(view.apply("DELIVERED", numbers[2]).items()).hasSize(1);

        // A request with no lines on a COMPLETED deal counts as delivered (the CEO's close ends the deal, and it was listed there before).
        long doneDeal = confirmedDeal();
        long doneBare = rounds.createDraft(doneDeal, null, salesActor).id();
        rounds.send(picked(doneBare), null, salesActor);
        rounds.forward(doneBare, manager);
        invoice(doneBare, "IV2612-OB5", "1000", issuer);
        jdbc.update("DELETE FROM sales.delivery_request_line WHERE delivery_request_id = :r", Map.of("r", doneBare));
        jdbc.update("UPDATE sales.ticket SET lifecycle = 'COMPLETED' WHERE ticket_id = :t", Map.of("t", doneDeal));
        assertThat(view.apply("DELIVERED", "IV2612-OB5").items()).as("no lines on a COMPLETED deal: delivered, not lost").hasSize(1);
        assertThat(view.apply("ALL", "IV2612-OB5").counts().all()).isEqualTo(1);

        // Her own delivered-side status on a request with no lines finishes it everywhere, not only on the list: it leaves home,
        // cannot be filed on a trip, and the queue count agrees with the queue list.
        var herOwn = rounds.addShipStatus("ส่งต่อตัวแทนลูกค้า", "DELIVERED", manager);
        long ownDeal = confirmedDeal();
        long ownBare = rounds.createDraft(ownDeal, null, salesActor).id();
        rounds.send(picked(ownBare), null, salesActor);
        rounds.forward(ownBare, manager);
        invoice(ownBare, "IV2612-OB6", "1000", issuer);
        jdbc.update("DELETE FROM sales.delivery_request_line WHERE delivery_request_id = :r", Map.of("r", ownBare));
        assertThat(trips.home(manager).waiting()).extracting(r -> r.roundId()).contains(ownBare);
        rounds.setShipStatus(ownBare, new DeliveryRequestDtos.ShipStatusRequest(herOwn.code(), null, null), manager);
        assertThat(view.apply("DELIVERED", "IV2612-OB6").items()).hasSize(1);
        assertThat(trips.home(manager).waiting()).extracting(r -> r.roundId()).doesNotContain(ownBare);
        refusal(() -> trips.schedule(new th.co.glr.hr.deliverytrip.DeliveryTripDtos.ScheduleRequest(ownBare, TODAY, "เช้า", "รถกระบะ (บริษัท)", null), manager), HttpStatus.CONFLICT);
        // A request with no lines can be cancelled by her even when delivered (nothing recorded), and moved back again.
        rounds.setShipStatus(ownBare, new DeliveryRequestDtos.ShipStatusRequest("CANCELLED", "ลูกค้ายกเลิก", null), manager);
        assertThat(view.apply("ALL", "IV2612-OB6").items()).singleElement().satisfies(i -> assertThat(i.group()).isEqualTo("CANCELLED"));
        rounds.setShipStatus(ownBare, new DeliveryRequestDtos.ShipStatusRequest(herOwn.code(), null, null), manager);
        var everything = view.apply("ALL", null);
        assertThat(everything.counts().queue()).as("the badge count is the queue list").isEqualTo(view.apply("QUEUE", null).total());

        assertThat(trips.outbound("ALL", q, null, null, "date", "desc", null, null, salesActor).counts()).as("the sales team reads it").isNotNull();
        assertThat(trips.outbound("ALL", q, null, null, "date", "desc", null, null, actor(manager.id(), "account")).counts()).as("account reads it too").isNotNull();
        UserPrincipal importUser = actor(manager.id(), "import");
        refusal(() -> trips.outbound("QUEUE", null, null, null, "date", "desc", null, null, importUser), HttpStatus.FORBIDDEN);
        refusal(() -> trips.outbound("NOPE", null, null, null, "date", "desc", null, null, manager), HttpStatus.BAD_REQUEST);
    }

    @Test
    void aNicknameOnlyMatchesSalesSupport_aFullNameMatchesAnyone_andTheSalesCardShowsVehicleAndDriver() throws Exception {
        EmployeeRepository employees = new EmployeeRepository(jdbc, new EmployeeReferenceRepository(jdbc),
            new EmployeeCodeGenerator(jdbc));
        UserPrincipal manager = actor(createEmployee(employees, "หัวหน้าคลัง คนขับ", "wh-mgr-drv@glr.co.th", "WH", "คลังสินค้า", "ผู้จัดการ"), "warehouse");
        long outsider = createEmployee(employees, "สมหมาย ทดลองใช้", "outsider-drv@glr.co.th", "WH", "คลังสินค้า", null);
        jdbc.update("UPDATE hr.employee SET nickname = 'หมาย' WHERE employee_id = :e", Map.of("e", outsider));
        UserPrincipal issuer = issuer("issuer-drv@glr.co.th");
        var trips = transactional(new th.co.glr.hr.deliverytrip.DeliveryTripService(new th.co.glr.hr.deliverytrip.DeliveryTripRepository(jdbc),
            rounds, new th.co.glr.hr.auth.EmployeeAuthRepository(jdbc), new NotificationRepository(jdbc, SalesNotificationMailer.NO_OP), transactionManager));
        long ticket = confirmedDeal();
        long rid = rounds.createDraft(ticket, null, salesActor).id();
        rounds.send(picked(rid), null, salesActor);
        rounds.forward(rid, warehouse);
        invoice(rid, "IV2612-6", "1000", issuer);
        String vehicle = "รถ 6 ล้อ (ธรรมดา)";

        assertThat(trips.driverMatch("หมาย", manager).name()).as("a nickname outside Sales Support is nobody").isNull();
        assertThat(trips.driverMatch("สมหมาย ทดลองใช้", manager).name()).as("a full name matches any active employee").isNotNull();
        trips.schedule(new th.co.glr.hr.deliverytrip.DeliveryTripDtos.ScheduleRequest(rid, TODAY.plusDays(1), "บ่าย", vehicle, "หมาย"), manager);
        assertThat(notices(outsider, "DELIVERY_TRIP")).isEmpty();
        // The sales owner's card names the vehicle type and the driver, so it is never an empty bold line.
        assertThat(rounds.list(ticket, salesActor).rounds().get(0).trip()).satisfies(plan -> {
            assertThat(plan.vehicleType()).isEqualTo(vehicle);
            assertThat(plan.driver()).isEqualTo("หมาย");
            assertThat(plan.timeSlot()).isEqualTo("บ่าย");
        });
    }

    @Test
    void pickup_skipsTheTrips_needsTheCollectorsName_tellsSales_andOnlyTheManagerMaySwitchIt() throws Exception {
        EmployeeRepository employees = new EmployeeRepository(jdbc, new EmployeeReferenceRepository(jdbc),
            new EmployeeCodeGenerator(jdbc));
        UserPrincipal manager = actor(createEmployee(employees, "หัวหน้าคลัง รับเอง", "wh-mgr-pickup@glr.co.th", "WH", "คลังสินค้า", "ผู้จัดการ"), "warehouse");
        var trips = transactional(new th.co.glr.hr.deliverytrip.DeliveryTripService(new th.co.glr.hr.deliverytrip.DeliveryTripRepository(jdbc),
            rounds, new th.co.glr.hr.auth.EmployeeAuthRepository(jdbc), new NotificationRepository(jdbc, SalesNotificationMailer.NO_OP), transactionManager));
        UserPrincipal issuer = issuer("issuer-pickup@glr.co.th");
        long ticket = confirmedDeal();
        long rid = rounds.createDraft(ticket, null, salesActor).id();
        assertThat(rounds.update(rid, new UpdateRequest(null, null, null, null, null, true), salesActor).customerPickup()).isTrue();
        rounds.send(picked(rid), null, salesActor);
        rounds.forward(rid, warehouse);
        invoice(rid, "IV2611-950", "1000", issuer);
        jdbc.update("UPDATE sales.ticket SET fulfillment_status = 'GOODS_RECEIVED' WHERE ticket_id = :t", Map.of("t", ticket));
        new TicketRepository(jdbc).addEvent(ticket, salesActor.id(), "เจ้าของ", "GOODS_RECEIVED", null, null, null);

        assertThat(trips.home(manager).waiting()).extracting(r -> r.roundId()).doesNotContain(rid);
        assertThat(trips.home(manager).pickups()).extracting(r -> r.roundId()).contains(rid);
        refusal(() -> trips.create(new th.co.glr.hr.deliverytrip.DeliveryTripDtos.TripRequest(TODAY.plusDays(1), "สายบางนา", null, null, null,
            List.of(rid), null, null), manager), HttpStatus.CONFLICT);
        refusal(() -> rounds.setPickup(rid, false, warehouse), HttpStatus.FORBIDDEN);
        assertThat(rounds.setPickup(rid, false, manager).customerPickup()).isFalse();
        assertThat(trips.home(manager).waiting()).extracting(r -> r.roundId()).contains(rid);
        var pickedUp = rounds.setPickup(rid, true, manager);
        assertThat(pickedUp.customerPickup()).isTrue();
        assertThat(pickedUp.canCancelShip()).as("the planner keeps the cancel right in every round response").isTrue();

        refusal(() -> rounds.recordDelivery(rid, new th.co.glr.hr.ticket.RoundDeliveryRequest(null, true, null, "  ", null, null), manager), HttpStatus.BAD_REQUEST);
        refusal(() -> ticketService.completeDelivery(ticket, new th.co.glr.hr.ticket.CompleteDeliveryRequest(null, null), manager),
            HttpStatus.BAD_REQUEST); // the deal-level path reaches the same pickup round
        rounds.recordDelivery(rid, new th.co.glr.hr.ticket.RoundDeliveryRequest(null, true, null, "คุณสมชาย", null, null), manager);
        assertThat(notices(salesActor.id(), "DELIVERY_TRIP")).singleElement().satisfies(m -> assertThat(m).contains("คุณสมชาย"));
        assertThat(rounds.list(ticket, salesActor).rounds().get(0).collected().by()).isEqualTo("คุณสมชาย");
        assertThat(notices(salesActor.id(), "DELIVERY_RECORDED")).as("one notice, not two").isEmpty();
        assertThat(trips.home(manager).pickups()).extracting(r -> r.roundId()).doesNotContain(rid);
        refusal(() -> rounds.setPickup(rid, false, manager), HttpStatus.CONFLICT);
    }

    /** Spec 0022: รหัสลูกค้า is optional at every step; the sales owner picks, changes or clears it in any status (also once
     * invoiced) but never creates one; the warehouse manager and Sales Support also create codes; a duplicate is refused. */
    @Test
    void customerCode_isNeverRequired_salesSetsItInAnyStatus_andOnlyTheWarehouseManagerAndSalesSupportCreateCodes() throws Exception {
        EmployeeRepository employees = new EmployeeRepository(jdbc, new EmployeeReferenceRepository(jdbc),
            new EmployeeCodeGenerator(jdbc));
        UserPrincipal manager = actor(createEmployee(employees, "หัวหน้าคลัง รหัสลูกค้า", "wh-mgr-code@glr.co.th", "WH", "คลังสินค้า", "ผู้จัดการ"), "warehouse");
        jdbc.update("INSERT INTO hr.employee_grant (employee_id, capability) SELECT employee_id, 'MANAGE_ALL_SALES_DOCUMENTS' FROM hr.employee WHERE employee_id = :id ON CONFLICT (employee_id, capability) WHERE revoked_at IS NULL DO NOTHING",
            Map.of("id", otherSales.id()));
        UserPrincipal salesSupport = otherSales;
        jdbc.update("INSERT INTO customers.accounting_code (code, name, tax_id) VALUES ('T0412', 'บริษัท ทดสอบรหัส จำกัด', '0105500000412')", Map.of());
        UserPrincipal issuer = issuer("issuer-code@glr.co.th");

        // No code at any step: the request is sent, forwarded and invoiced all the same.
        long ticket = confirmedDeal();
        long rid = rounds.createDraft(ticket, null, salesActor).id();
        RoundDto draft = rounds.list(ticket, salesActor).rounds().get(0);
        assertThat(draft.customerCode()).isNull();
        assertThat(draft.canEditCustomerCode()).isTrue();
        assertThat(draft.canCreateCustomerCode()).as("sales picks, never creates").isFalse();
        rounds.send(picked(rid), null, salesActor);
        rounds.forward(rid, warehouse);
        invoice(rid, "IV2612-412", "1000", issuer);
        assertThat(rounds.list(ticket, salesActor).rounds().get(0).status()).isEqualTo("INVOICED");

        // Once invoiced, the owner still sets, changes and clears it; a code not in the register is a 400; no create.
        RoundDto set = rounds.setCustomerCode(rid, "t0412", salesActor);
        assertThat(set.customerCode()).as("the register's own spelling").isEqualTo("T0412");
        assertThat(set.customerCodeName()).isEqualTo("บริษัท ทดสอบรหัส จำกัด");
        assertThat(set.customerCodeSetAt()).isNotNull();
        assertThat(set.customerCodeSetByName()).isNotBlank();
        refusal(() -> rounds.setCustomerCode(rid, "NOPE-1", salesActor), HttpStatus.BAD_REQUEST);
        refusal(() -> rounds.createCustomerCode(rid, new DeliveryRequestDtos.CreateCustomerCodeRequest("T0412-2", "ชื่อ", null, null, true),
            salesActor), HttpStatus.FORBIDDEN);
        assertThat(rounds.setCustomerCode(rid, "  ", salesActor).customerCode()).isNull();
        assertThat(jdbc.queryForList("SELECT message FROM sales.ticket_event WHERE ticket_id = :t AND kind = 'DELIVERY_CUSTOMER_CODE_SET' ORDER BY event_id",
            Map.of("t", ticket), String.class)).containsExactly("คำขอส่งของ ครั้งที่ 1 · รหัสลูกค้า ไม่ระบุ → T0412",
                "คำขอส่งของ ครั้งที่ 1 · รหัสลูกค้า T0412 → ไม่ระบุ");

        // Other warehouse staff, another rep and account only read it.
        refusal(() -> rounds.setCustomerCode(rid, "T0412", warehouse), HttpStatus.FORBIDDEN);
        refusal(() -> rounds.customerCodeOptions(rid, null, warehouse), HttpStatus.FORBIDDEN);
        assertThat(rounds.list(ticket, warehouse).rounds().get(0).canEditCustomerCode()).isFalse();

        // The warehouse manager and Sales Support create codes, also after the invoice; a duplicate is refused whatever its case.
        assertThat(rounds.list(ticket, manager).rounds().get(0).canCreateCustomerCode()).isTrue();
        var created = rounds.createCustomerCode(rid, new DeliveryRequestDtos.CreateCustomerCodeRequest(" T0412-2 ",
            "บริษัท ทดสอบรหัส จำกัด", null, "สาขา 2", true), manager);
        assertThat(created.code().code()).isEqualTo("T0412-2");
        assertThat(created.round().customerCode()).isEqualTo("T0412-2");
        assertThat(refusal(() -> rounds.createCustomerCode(rid, new DeliveryRequestDtos.CreateCustomerCodeRequest("t0412-2", "อื่น",
            null, null, false), salesSupport), HttpStatus.CONFLICT).getMessage()).isEqualTo("รหัส T0412-2 มีอยู่แล้ว เลือกจากรายการแทน");
        var bySupport = rounds.createCustomerCode(rid, new DeliveryRequestDtos.CreateCustomerCodeRequest("T0412-3", "บริษัท ทดสอบรหัส จำกัด",
            "0105500000412", null, false), salesSupport);
        assertThat(bySupport.round().customerCode()).as("not applied unless asked").isEqualTo("T0412-2");
        refusal(() -> rounds.createCustomerCode(rid, new DeliveryRequestDtos.CreateCustomerCodeRequest("T9", " ", null, null, false),
            manager), HttpStatus.BAD_REQUEST);

        // The next request of the same customer: the used code comes first and is the suggestion; the send takes a code too.
        long next = confirmedDeal();
        long nextRid = rounds.createDraft(next, null, salesActor).id();
        var options = rounds.customerCodeOptions(nextRid, null, salesActor);
        assertThat(options.suggested()).isEqualTo("T0412-2");
        assertThat(options.used()).extracting(DeliveryRequestDtos.UsedCodeDto::code).containsExactly("T0412-2");
        assertThat(options.canCreate()).isFalse();
        assertThat(rounds.customerCodeOptions(nextRid, "0412", salesActor).matches())
            .extracting(DeliveryRequestDtos.RegisterCodeDto::code).containsExactly("T0412", "T0412-3");
        RoundDto sent = rounds.send(picked(nextRid), null, null, null, "T0412-3", salesActor);
        assertThat(sent.customerCode()).isEqualTo("T0412-3");

        // A code that is not in the register never blocks a draft or a send: it is ignored and the round keeps what it had.
        long third = confirmedDeal();
        long thirdRid = rounds.createDraft(third, null, "NOPE-9", salesActor).id();
        assertThat(rounds.list(third, salesActor).rounds().get(0).customerCode()).isNull();
        assertThat(rounds.send(picked(thirdRid), null, null, null, "NOPE-9", salesActor).customerCode()).isNull();
    }

    // ── request #141: the warehouse manager's desk ─────────────────────────────────────────

    private UserPrincipal plannerNamed(String email) {
        EmployeeRepository employees = new EmployeeRepository(jdbc, new EmployeeReferenceRepository(jdbc), new EmployeeCodeGenerator(jdbc));
        return actor(createEmployee(employees, "ผู้จัดการคลัง โต๊ะส่งของ", email, "WH", "คลังสินค้า", "ผู้จัดการ"), "warehouse");
    }

    private th.co.glr.hr.deliverytrip.DeliveryTripService desk() {
        return transactional(new th.co.glr.hr.deliverytrip.DeliveryTripService(new th.co.glr.hr.deliverytrip.DeliveryTripRepository(jdbc),
            rounds, new th.co.glr.hr.auth.EmployeeAuthRepository(jdbc), new NotificationRepository(jdbc, SalesNotificationMailer.NO_OP), transactionManager));
    }

    /** A deal with one sent round: forwarded to the issuer and invoiced when {@code invoiced}. Returns {ticket, round}. */
    /** Spec 0027: ใบจ่ายสินค้า is the manager's paper; from a job or with none; never touches goods, stock, stage or queue. */
    @Test
    void goodsIssue_isTheManagersPaper_numberedPerMonth_priceRulesHold_andItNeverMovesGoodsStageOrQueue() throws Exception {
        EmployeeRepository employees = new EmployeeRepository(jdbc, new EmployeeReferenceRepository(jdbc),
            new EmployeeCodeGenerator(jdbc));
        UserPrincipal manager = actor(createEmployee(employees, "หัวหน้าคลัง ใบจ่าย", "wh-mgr-gi@glr.co.th", "WH", "คลังสินค้า", "ผู้จัดการ"), "warehouse");
        UserPrincipal importer = actor(createEmployee(employees, "พนักงานนำเข้า ใบจ่าย", "imp-gi@glr.co.th", "IMP", "นำเข้า", null), "import");
        var gi = transactional(new th.co.glr.hr.goodsissue.GoodsIssueService(new th.co.glr.hr.goodsissue.GoodsIssueRepository(jdbc),
            ticketService, rounds, new th.co.glr.hr.auth.EmployeeAuthRepository(jdbc), new th.co.glr.hr.ticket.TicketRepository(jdbc)));
        var trips = transactional(new th.co.glr.hr.deliverytrip.DeliveryTripService(new th.co.glr.hr.deliverytrip.DeliveryTripRepository(jdbc),
            rounds, new th.co.glr.hr.auth.EmployeeAuthRepository(jdbc), new NotificationRepository(jdbc, SalesNotificationMailer.NO_OP), transactionManager));
        long[] job = sentRound("IV2612-GI1", false);
        // A job made through the direct quotation carries its sold price on the quotation line, never on the ticket item.
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM sales.ticket_item WHERE ticket_id = :t AND approved_price IS NOT NULL", Map.of("t", job[0]), Integer.class)).isZero();

        // Only the manager fills and issues one.
        refusal(() -> gi.prefill(job[1], warehouse), HttpStatus.FORBIDDEN);
        refusal(() -> gi.prefill(job[1], salesActor), HttpStatus.FORBIDDEN);
        var form = gi.prefill(job[1], manager);
        assertThat(form.lines()).isNotEmpty();
        BigDecimal sold = jdbc.queryForObject("""
            SELECT COALESCE(qi.final_unit_price, qi.unit_price) FROM sales.ticket_item ti
              JOIN sales.quotation_item qi ON qi.quotation_item_id = ti.source_quotation_item_id
             WHERE ti.item_id = :i""", Map.of("i", form.lines().get(0).itemId()), BigDecimal.class);
        assertThat(sold).isPositive();
        assertThat(form.lines().get(0).unitPrice()).as("the price it was sold for, from the quotation line").isEqualByComparingTo(sold);
        assertThat(form.lines().get(0).itemCode()).as("never the model repeated as a code").isNotEqualTo(
            jdbc.queryForObject("SELECT model FROM sales.ticket_item WHERE item_id = :i", Map.of("i", form.lines().get(0).itemId()), String.class));
        // Tax ID and address come from the customer record when the request has none, as one source for the paper.
        long cust = jdbc.queryForObject("SELECT customer_id FROM sales.ticket WHERE ticket_id = :t", Map.of("t", job[0]), Long.class);
        jdbc.update("UPDATE customers.customer SET tax_id = '0105500000001', legacy_address = '99 ถนนตัวอย่าง' WHERE customer_id = :c", Map.of("c", cust));
        assertThat(gi.prefill(job[1], manager).customerTaxId()).isEqualTo("0105500000001");
        assertThat(gi.prefill(job[1], manager).customerAddress()).contains("ถนนตัวอย่าง");
        jdbc.update("UPDATE sales.delivery_request SET invoice_customer_name = 'บริษัท ผู้ซื้ออีกราย จำกัด' WHERE delivery_request_id = :r", Map.of("r", job[1]));
        assertThat(gi.prefill(job[1], manager).customerTaxId()).as("another buyer: never the job customer's tax ID").isNull();
        jdbc.update("UPDATE sales.delivery_request SET invoice_customer_name = NULL WHERE delivery_request_id = :r", Map.of("r", job[1]));
        assertThat(form.lines().get(0).qtyIssued()).as("จ่ายจริง starts at 0").isEqualByComparingTo("0");
        assertThat(form.invoiceNumber()).as("before the invoice the box is blank").isNull();
        refusal(() -> gi.issue(form, warehouse), HttpStatus.FORBIDDEN);
        refusal(() -> gi.issue(form, salesActor), HttpStatus.FORBIDDEN);

        // Before the goods, stage and queue are read; the papers must leave all of them as they are.
        java.util.function.Supplier<List<Object>> world = () -> List.of(
            jdbc.queryForObject("SELECT COALESCE(SUM(qty_delivered), 0) FROM sales.ticket_item WHERE ticket_id = :t", Map.of("t", job[0]), BigDecimal.class).stripTrailingZeros(),
            jdbc.queryForObject("SELECT sales_stage || '/' || fulfillment_status FROM sales.ticket WHERE ticket_id = :t", Map.of("t", job[0]), String.class),
            jdbc.queryForObject("SELECT COUNT(*) FROM sales.delivery_record WHERE ticket_id = :t", Map.of("t", job[0]), Integer.class),
            trips.home(manager).waiting().size());
        List<Object> before = world.get();

        // Numbers: set the start, then GI-YYMM-NNNN, never reused after a cancel.
        String ym = java.time.LocalDate.now(java.time.ZoneId.of("Asia/Bangkok")).format(java.time.format.DateTimeFormatter.ofPattern("yyMM"));
        refusal(() -> gi.setNext(9001, warehouse), HttpStatus.FORBIDDEN);
        gi.setNext(9001, manager);
        var first = gi.issue(form, manager);
        assertThat(first.docNumber()).isEqualTo("GI-" + ym + "-9001");
        // 0 issued: the total uses what was ordered; prices are before VAT, 7% on the sum.
        var oneLine = first.lines().get(0);
        BigDecimal expectedNet = form.lines().stream().map(l -> l.unitPrice().multiply(l.qtyOrdered()).setScale(2, java.math.RoundingMode.HALF_UP))
            .reduce(BigDecimal.ZERO, BigDecimal::add);
        assertThat(first.netAmount()).isEqualByComparingTo(expectedNet);
        assertThat(first.vatAmount()).isEqualByComparingTo(expectedNet.multiply(new BigDecimal("0.07")).setScale(2, java.math.RoundingMode.HALF_UP));
        assertThat(first.totalAmount()).isEqualByComparingTo(first.netAmount().add(first.vatAmount()));
        assertThat(oneLine.qtyIssued()).isEqualByComparingTo("0");

        // Rules of the form: issued may not exceed ordered; prices all or none; a number may not be set backwards.
        var tooMany = new th.co.glr.hr.goodsissue.GoodsIssueDtos.GoodsIssueRequest(form.deliveryRequestId(), form.customerName(), null, null, null, null, null,
            null, null, "UNSPECIFIED", null, null, List.of(new th.co.glr.hr.goodsissue.GoodsIssueDtos.LineInput(null, "TILE", "กระเบื้องตัวอย่าง", null,
                BigDecimal.TEN, new BigDecimal("11"), null, null, null)));
        assertThat(refusal(() -> gi.issue(tooMany, manager), HttpStatus.BAD_REQUEST).getMessage()).contains("ไม่เกินจำนวนสั่ง");
        var halfPriced = new th.co.glr.hr.goodsissue.GoodsIssueDtos.GoodsIssueRequest(null, null, null, null, null, null, null, null, null, "UNSPECIFIED",
            null, null, List.of(new th.co.glr.hr.goodsissue.GoodsIssueDtos.LineInput(null, "A", "ตัวอย่าง A", null, BigDecimal.TEN, BigDecimal.ONE,
                BigDecimal.ONE, null, null), new th.co.glr.hr.goodsissue.GoodsIssueDtos.LineInput(null, "B", "ตัวอย่าง B <b>", null, BigDecimal.TEN,
                    BigDecimal.ZERO, null, null, null)));
        refusal(() -> gi.issue(halfPriced, manager), HttpStatus.BAD_REQUEST);
        refusal(() -> gi.setNext(9001, manager), HttpStatus.CONFLICT);

        // No job: only a history record; prices blank print 0.00; the customer is optional.
        var noPrice = new th.co.glr.hr.goodsissue.GoodsIssueDtos.GoodsIssueRequest(null, null, null, null, null, null, null, null, null, "UNSPECIFIED",
            null, "ตัวอย่างสำหรับงานแสดงสินค้า", List.of(new th.co.glr.hr.goodsissue.GoodsIssueDtos.LineInput(null, "A", "ตัวอย่าง A <b>", null, BigDecimal.TEN,
                BigDecimal.ONE, null, null, null)));
        var alone = gi.issue(noPrice, manager);
        assertThat(alone.docNumber()).isEqualTo("GI-" + ym + "-9002");
        assertThat(alone.ticketId()).isNull();
        assertThat(alone.netAmount()).isEqualByComparingTo("0");
        assertThat(alone.lines().get(0).unitPrice()).isNull();

        // Reading: the owner reads the one of the job, not the other's, and not the one with no job; the warehouse reads both.
        assertThat(gi.get(first.id(), salesActor).docNumber()).isEqualTo(first.docNumber());
        refusal(() -> gi.get(first.id(), otherSales), HttpStatus.FORBIDDEN);
        refusal(() -> gi.get(alone.id(), salesActor), HttpStatus.FORBIDDEN);
        refusal(() -> gi.get(first.id(), importer), HttpStatus.FORBIDDEN);
        assertThat(gi.get(alone.id(), warehouse).docNumber()).isEqualTo(alone.docNumber());
        assertThat(gi.list(null, null, null, null, null, null, null, salesActor).items()).extracting(r -> r.docNumber()).containsExactly(first.docNumber());
        assertThat(gi.list(null, null, null, null, null, null, null, warehouse).items()).extracting(r -> r.docNumber()).containsExactly(alone.docNumber(), first.docNumber());
        refusal(() -> gi.list(null, null, null, null, null, null, null, importer), HttpStatus.FORBIDDEN);

        // Before or after the invoice: once it is issued the box fills, and a second paper of the same job is fine.
        assertThat(world.get()).as("papers moved neither goods, stage, records nor the queue").isEqualTo(before);
        rounds.forward(job[1], warehouse);
        invoice(job[1], "IV2612-GI1", "1000", issuer("issuer-gi1@glr.co.th"));
        assertThat(gi.prefill(job[1], manager).invoiceNumber()).isEqualTo("IV2612-GI1");
        var second = gi.issue(gi.prefill(job[1], manager), manager);
        assertThat(second.invoiceNumber()).isEqualTo("IV2612-GI1");
        assertThat(second.docNumber()).isEqualTo("GI-" + ym + "-9003");

        // The paper itself: the Excel file reads back, the HTML escapes what was typed and names the form.
        try (var wb = org.apache.poi.ss.usermodel.WorkbookFactory.create(new java.io.ByteArrayInputStream(
            th.co.glr.hr.goodsissue.GoodsIssueDocument.xlsx(first)))) {
            assertThat(wb.getSheetAt(0).getRow(4).getCell(8).getStringCellValue()).contains(first.docNumber());
        }
        assertThat(th.co.glr.hr.goodsissue.GoodsIssueDocument.html(alone)).contains("F-WH-012(1)").contains("ตัวอย่าง A &lt;b&gt;").doesNotContain("<b>ตัวอย่าง");

        // Cancel: manager only, a reason of 5 or more, the paper stays, the number is not handed out again.
        refusal(() -> gi.cancel(alone.id(), "ออกผิดใบ ทดสอบ", warehouse), HttpStatus.FORBIDDEN);
        refusal(() -> gi.cancel(alone.id(), "สั้น", manager), HttpStatus.BAD_REQUEST);
        var cancelled = gi.cancel(alone.id(), "ออกผิดใบ ทดสอบ", manager);
        assertThat(cancelled.status()).isEqualTo("CANCELLED");
        assertThat(cancelled.docNumber()).isEqualTo(alone.docNumber());
        refusal(() -> gi.cancel(alone.id(), "ออกผิดใบ ทดสอบ", manager), HttpStatus.CONFLICT);
        assertThat(gi.list(null, "CANCELLED", null, null, null, null, null, warehouse).items()).extracting(r -> r.docNumber()).containsExactly(alone.docNumber());
        assertThat(gi.issue(noPrice, manager).docNumber()).isEqualTo("GI-" + ym + "-9004");

        // Numbers the columns cannot hold, or with more decimals than the paper prints, are a Thai 400 (never a 500 or a 0.00).
        java.util.function.BiFunction<BigDecimal, BigDecimal, th.co.glr.hr.goodsissue.GoodsIssueDtos.GoodsIssueRequest> withNumbers = (qty, price) ->
            new th.co.glr.hr.goodsissue.GoodsIssueDtos.GoodsIssueRequest(null, null, null, null, null, null, null, null, null, null, null, null,
                List.of(new th.co.glr.hr.goodsissue.GoodsIssueDtos.LineInput(null, "A", "ตัวอย่าง", null, qty, BigDecimal.ZERO, price, null, null)));
        assertThat(refusal(() -> gi.issue(withNumbers.apply(new BigDecimal("100000"), null), manager), HttpStatus.BAD_REQUEST).getMessage()).contains("ต้องไม่เกิน");
        assertThat(refusal(() -> gi.issue(withNumbers.apply(new BigDecimal("0.004"), null), manager), HttpStatus.BAD_REQUEST).getMessage()).contains("ทศนิยม");
        assertThat(refusal(() -> gi.issue(withNumbers.apply(BigDecimal.TEN, new BigDecimal("0.00001")), manager), HttpStatus.BAD_REQUEST).getMessage()).contains("ทศนิยม");
        assertThat(refusal(() -> gi.issue(withNumbers.apply(BigDecimal.TEN, new BigDecimal("1000000")), manager), HttpStatus.BAD_REQUEST).getMessage()).contains("ต้องไม่เกิน");
        assertThat(gi.issue(withNumbers.apply(new BigDecimal("99999.99"), new BigDecimal("999999.99")), manager).totalAmount()).isPositive();

        // The history: a page at a time with the true total, the issue date range, and a % or _ typed in the search means itself.
        var today = java.time.LocalDate.now(java.time.ZoneId.of("Asia/Bangkok"));
        var all = gi.list(null, null, null, null, null, null, null, warehouse);
        var firstPage = gi.list(null, null, null, null, 0, 2, null, warehouse);
        var secondPage = gi.list(null, null, null, null, 1, 2, null, warehouse);
        assertThat(firstPage.items()).hasSize(2);
        assertThat(firstPage.total()).isEqualTo(all.total()).isGreaterThan(2);
        assertThat(secondPage.items()).extracting(r -> r.docNumber()).doesNotContainAnyElementsOf(firstPage.items().stream().map(r -> r.docNumber()).toList());
        assertThat(gi.list(null, null, today, today, null, null, null, warehouse).total()).isEqualTo(all.total());
        assertThat(gi.list(null, null, today.plusDays(1), null, null, null, null, warehouse).items()).isEmpty();
        assertThat(gi.list(null, null, null, today.minusDays(1), null, null, null, warehouse).items()).isEmpty();
        assertThat(gi.list("%", null, null, null, null, null, null, warehouse).items()).isEmpty();
        assertThat(gi.list("GI_", null, null, null, null, null, null, warehouse).items()).isEmpty();
        assertThat(gi.list("GI-" + ym, null, null, null, null, null, null, warehouse).total()).isEqualTo(all.total());

        // The picker: any sent request that is not cancelled, delivered ones too; found by customer, job code, invoice or project; manager only.
        String code = jdbc.queryForObject("SELECT code FROM sales.ticket WHERE ticket_id = :t", Map.of("t", job[0]), String.class);
        assertThat(gi.jobs(null, manager)).extracting(j -> j.requestId()).contains(job[1]);
        assertThat(gi.jobs(code, manager)).extracting(j -> j.requestId()).contains(job[1]);
        assertThat(gi.jobs("IV2612-GI1", manager)).extracting(j -> j.requestId()).contains(job[1]);
        assertThat(gi.jobs("%", manager)).isEmpty();
        refusal(() -> gi.jobs(null, warehouse), HttpStatus.FORBIDDEN);
        refusal(() -> gi.jobs(null, salesActor), HttpStatus.FORBIDDEN);

        // The rate is the round's own quotation's: an English quotation elsewhere on the job does not strip a Thai round.
        jdbc.update("""
            INSERT INTO sales.quotation (ticket_id, number, issued_by, origin, doc_status, quotation_version, document_language)
            SELECT ticket_id, 'QT-GI-EN-OTHER', issued_by, 'DEAL_DIRECT', 'ACCEPTED', 99, 'EN'
              FROM sales.quotation WHERE ticket_id = :t LIMIT 1""", Map.of("t", job[0]));
        assertThat(gi.prefill(job[1], manager).vatFree()).isFalse();
        assertThat(gi.issue(form, manager).vatAmount()).isPositive();

        // Owner rule 2026-12-30: the same job quoted in English carries no VAT, on the form and on the paper.
        jdbc.update("UPDATE sales.quotation SET document_language = 'EN' WHERE ticket_id = :t", Map.of("t", job[0]));
        assertThat(gi.prefill(job[1], manager).vatFree()).isTrue();
        var english = gi.issue(form, manager);
        assertThat(english.vatAmount()).isEqualByComparingTo("0");
        assertThat(english.totalAmount()).isEqualByComparingTo(expectedNet);

        // A cancelled request gets none; nothing above moved goods, stage, delivery records or the queue.
        assertThat(world.get().subList(0, 3)).isEqualTo(before.subList(0, 3));
        jdbc.update("UPDATE sales.delivery_request SET ship_status = 'CANCELLED' WHERE delivery_request_id = :r", Map.of("r", job[1]));
        refusal(() -> gi.issue(form, manager), HttpStatus.CONFLICT);
    }

    private long[] sentRound(String invoiceNumber, boolean invoiced) throws Exception {
        long ticket = confirmedDeal();
        jdbc.update("UPDATE sales.ticket SET fulfillment_status = 'GOODS_RECEIVED' WHERE ticket_id = :t", Map.of("t", ticket));
        new TicketRepository(jdbc).addEvent(ticket, salesActor.id(), "เจ้าของ", "GOODS_RECEIVED", null, null, null);
        long rid = rounds.createDraft(ticket, null, salesActor).id();
        rounds.send(picked(rid), null, salesActor);
        if (invoiced) {
            rounds.forward(rid, warehouse);
            invoice(rid, invoiceNumber, "1000", issuer("issuer-" + invoiceNumber.toLowerCase() + "@glr.co.th"));
        }
        return new long[] {ticket, rid};
    }

    @Test
    void recording_isTheManagersAlone_onEveryPath_andTheDealOwnerTheCeoAndOtherWarehouseStaffGet403() throws Exception {
        UserPrincipal manager = plannerNamed("wh-mgr-141a@glr.co.th");
        long[] t = sentRound("IV2612-141A", true);
        long ticket = t[0], rid = t[1];
        var line = rounds.list(ticket, warehouse).rounds().get(0).lines().get(0);
        var all = new th.co.glr.hr.ticket.RoundDeliveryRequest(null, true, null, "คุณลูกค้า", null, null);
        var oneLine = new th.co.glr.hr.ticket.RecordDeliveryRequest("WAREHOUSE", null,
            List.of(new th.co.glr.hr.ticket.RecordDeliveryRequest.Line(line.itemId(), BigDecimal.ONE)), null);
        var status = new DeliveryRequestDtos.ShipStatusRequest("OTHER", null, null);
        // "warehouse" is a plain warehouse person now that a manager exists.
        for (UserPrincipal who : List.of(salesActor, actor(salesActor.id(), "ceo"), warehouse, otherSales,
                actor(manager.id(), "import"), actor(manager.id(), "account"))) {
            refusal(() -> rounds.recordDelivery(rid, all, who), HttpStatus.FORBIDDEN);
            refusal(() -> ticketService.recordRoundDelivery(ticket, rid, all, who), HttpStatus.FORBIDDEN);
            refusal(() -> ticketService.recordPartialDelivery(ticket, oneLine, who), HttpStatus.FORBIDDEN);
            refusal(() -> ticketService.completeDelivery(ticket, new th.co.glr.hr.ticket.CompleteDeliveryRequest(null, null), who), HttpStatus.FORBIDDEN);
            refusal(() -> ticketService.warehouseRemaining(ticket, who), HttpStatus.FORBIDDEN);
            refusal(() -> rounds.setShipStatus(rid, status, who), HttpStatus.FORBIDDEN);
        }
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM sales.delivery_record WHERE ticket_id = :t", Map.of("t", ticket), Integer.class)).isZero();
        assertThat(jdbc.queryForObject("SELECT ship_status FROM sales.delivery_request WHERE delivery_request_id = :r", Map.of("r", rid), String.class)).isNull();

        assertThat(rounds.list(ticket, manager).rounds().get(0).viewer().canRecordDelivery()).isTrue();
        assertThat(rounds.setShipStatus(rid, status, manager).shipStatus()).isEqualTo("OTHER");
        ticketService.recordPartialDelivery(ticket, oneLine, manager);
        rounds.recordDelivery(rid, all, manager);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM sales.delivery_record WHERE ticket_id = :t", Map.of("t", ticket), Integer.class)).isEqualTo(2);
    }

    @Test
    void sales_stillCreatesAndSendsARequest_theRightsOfTheDealsOwnerAreUnchanged() throws Exception {
        plannerNamed("wh-mgr-141b@glr.co.th");
        long ticket = confirmedDeal();
        RoundDto draft = rounds.createDraft(ticket, null, salesActor);
        assertThat(draft.status()).isEqualTo("DRAFT");
        assertThat(rounds.send(picked(draft.id()), null, salesActor).status()).isEqualTo("SENT");
        assertThat(ticketService.canWriteDeliveryRounds(new TicketRepository(jdbc).findSummaryById(ticket).orElseThrow(), salesActor)).isTrue();
        assertThat(ticketService.canRecordGoods(salesActor)).isFalse();
    }

    @Test
    void thePlanner_attachesAndConfirmsAnInvoiceOnASentRoundInOneStep_importAndOtherWarehouseStaffCannot_andSheReadsNoMoney() throws Exception {
        UserPrincipal manager = plannerNamed("wh-mgr-141c@glr.co.th");
        long[] t = sentRound(null, false);
        long rid = t[1];
        var pdf = new MockMultipartFile("file", "IV2612-141C.pdf", "application/pdf",
            TaxInvoicePdfReaderTest.pdf("No. IV2612-141C", "Grand Total 1000"));
        var confirm = new DeliveryRequestDtos.ConfirmInvoiceRequest("IV2612-141C", java.time.LocalDate.now(), new BigDecimal("1000"));
        for (UserPrincipal who : List.of(warehouse, actor(manager.id(), "import"))) {
            refusal(() -> rounds.attachTaxInvoice(rid, pdf, who), HttpStatus.FORBIDDEN);
            refusal(() -> rounds.confirmInvoice(rid, confirm, who), HttpStatus.FORBIDDEN);
        }
        assertThat(jdbc.queryForObject("SELECT status FROM sales.delivery_request WHERE delivery_request_id = :r", Map.of("r", rid), String.class)).isEqualTo("SENT");

        rounds.attachTaxInvoice(rid, pdf, manager);
        RoundDto confirmed = rounds.confirmInvoice(rid, confirm, manager);
        assertThat(confirmed.status()).isEqualTo("INVOICED");
        assertThat(confirmed.invoice().number()).isEqualTo("IV2612-141C");
        assertThat(confirmed.invoice().recordedAmount()).as("the warehouse view carries no money received").isNull();
        assertThat(confirmed.invoice().receiptId()).isNull();
        assertThat(eventKinds(t[0])).contains("DELIVERY_REQUEST_FORWARDED");
    }

    @Test
    void invoicedOutsideRound_goesStraightToTheIssuers_theWarehouseCheckIsRecordedOnItsOwn_andUnmarkedRoundsStillWait() throws Exception {
        UserPrincipal manager = plannerNamed("wh-mgr-0028@glr.co.th");
        UserPrincipal iss = issuer("issuer-0028@glr.co.th");
        long[] plain = sentRound(null, false);
        var confirm = new DeliveryRequestDtos.ConfirmInvoiceRequest("IV2612-0028A", java.time.LocalDate.now(), new BigDecimal("1000"));
        refusal(() -> rounds.confirmInvoice(plain[1], confirm, iss), HttpStatus.CONFLICT); // unmarked and SENT: the issuer cannot act

        // A flagged send is FORWARDED at once: the issuer works it as any forwarded round.
        long ticket = confirmedDeal();
        jdbc.update("UPDATE sales.ticket SET fulfillment_status = 'GOODS_RECEIVED' WHERE ticket_id = :t", Map.of("t", ticket));
        new TicketRepository(jdbc).addEvent(ticket, salesActor.id(), "เจ้าของ", "GOODS_RECEIVED", null, null, null);
        long rid = rounds.createDraft(ticket, null, salesActor).id();
        rounds.update(rid, new DeliveryRequestDtos.UpdateRequest(null, null, null, null, null, null, null, null, null, null,
            null, null, null, null, true), salesActor);
        RoundDto sent = rounds.send(picked(rid), null, salesActor);
        assertThat(sent.status()).isEqualTo("FORWARDED");
        assertThat(sent.warehouseCheckedAt()).isNull();
        assertThat(rounds.invoiceQueue(null, null, iss)).extracting(DeliveryRequestDtos.InvoiceQueueItem::roundId).contains(rid);
        assertThat(rounds.list(ticket, manager).rounds().get(0).viewer().canReview()).isTrue();
        java.time.LocalDate planned = java.time.LocalDate.now().plusDays(3);
        rounds.setPlannedShipDate(rid, planned, manager);

        invoice(rid, "IV2612-0028B", "1000", iss);
        RoundDto invoiced = rounds.list(ticket, manager).rounds().get(0);
        assertThat(invoiced.status()).isEqualTo("INVOICED");
        assertThat(invoiced.warehouseCheckedAt()).isNull();
        assertThat(invoiced.viewer().canReview()).isTrue();
        assertThat(refusal(() -> rounds.recordDelivery(rid, new th.co.glr.hr.ticket.RoundDeliveryRequest(null, true, null, "คุณลูกค้า", null, null), manager),
            HttpStatus.CONFLICT).getMessage()).contains("ตรวจเอกสาร");
        refusal(() -> rounds.sendBack(rid, new DeliveryRequestDtos.ReturnRequest(List.of(), "ข้อมูลไม่ครบ"), manager), HttpStatus.CONFLICT);

        // deal level: naming the round is refused; naming none skips it, so there is no invoiced round and a note is asked for
        var line = invoiced.lines().get(0);
        var one = List.of(new th.co.glr.hr.ticket.RecordDeliveryRequest.Line(line.itemId(), BigDecimal.ONE));
        var named = new th.co.glr.hr.ticket.RecordDeliveryRequest("WAREHOUSE", null, one, null, null, rid, null);
        var unnamed = new th.co.glr.hr.ticket.RecordDeliveryRequest("WAREHOUSE", null, one, null, null, null, null);
        assertThat(refusal(() -> ticketService.recordPartialDelivery(ticket, named, manager), HttpStatus.CONFLICT).getMessage()).contains("ตรวจเอกสาร");
        assertThat(refusal(() -> ticketService.recordPartialDelivery(ticket, unnamed, manager), HttpStatus.CONFLICT).getDetails())
            .containsEntry("code", "NO_INVOICE_NOTE_REQUIRED");

        RoundDto checked = rounds.forward(rid, manager);
        assertThat(checked.status()).isEqualTo("INVOICED");
        assertThat(checked.warehouseCheckedAt()).isNotNull();
        assertThat(checked.plannedShipDate()).isEqualTo(planned);
        assertThat(checked.viewer().canReview()).isFalse();

        // The warehouse can send a flagged FORWARDED round it has not checked back to sales.
        long t2 = confirmedDeal();
        jdbc.update("UPDATE sales.ticket SET fulfillment_status = 'GOODS_RECEIVED' WHERE ticket_id = :t", Map.of("t", t2));
        new TicketRepository(jdbc).addEvent(t2, salesActor.id(), "เจ้าของ", "GOODS_RECEIVED", null, null, null);
        long r2 = rounds.createDraft(t2, null, salesActor).id();
        rounds.update(r2, new DeliveryRequestDtos.UpdateRequest(null, null, null, null, null, null, null, null, null, null,
            null, null, null, null, true), salesActor);
        rounds.send(picked(r2), null, salesActor);
        assertThat(rounds.sendBack(r2, new DeliveryRequestDtos.ReturnRequest(List.of(), "ข้อมูลไม่ครบ"), manager).status()).isEqualTo("RETURNED");
    }

    @Test
    void aRequestStaysInTheQueueUntilItIsRecorded_whateverItsStatusOrTheJobsHandSetStage() throws Exception {
        UserPrincipal manager = plannerNamed("wh-mgr-141d@glr.co.th");
        var trips = desk();
        long[] t = sentRound("IV2612-141D", true);
        long ticket = t[0], rid = t[1];
        rounds.setShipStatus(rid, new DeliveryRequestDtos.ShipStatusRequest("BY_ROUND", null, null), manager);
        var row = trips.outbound("ALL", "IV2612-141D", null, null, "date", "desc", null, null, manager).items();
        assertThat(row).singleElement().satisfies(i -> {
            assertThat(i.group()).isEqualTo("QUEUE");
            assertThat(i.tripId()).isNull();
            assertThat(i.statusLabel()).isEqualTo("ตามรอบรถ");
        });
        // A stage set by hand on the job is not a delivery.
        new TicketRepository(jdbc).updateSalesStage(ticket, "DELIVERED");
        assertThat(trips.outbound("ALL", "IV2612-141D", null, null, "date", "desc", null, null, manager).items())
            .singleElement().satisfies(i -> assertThat(i.group()).isEqualTo("QUEUE"));
        assertThat(trips.outbound("DELIVERED", "IV2612-141D", null, null, "date", "desc", null, null, manager).items()).isEmpty();
    }

    @Test
    void herOwnStatuses_oneInEachGroup_theQueueOneKeepsTheRequestWaiting_theDeliveredOneMovesItOnlyOnceRecorded() throws Exception {
        UserPrincipal manager = plannerNamed("wh-mgr-141e@glr.co.th");
        var trips = desk();
        var waiting = rounds.addShipStatus("รอลูกค้านัดวัน", "QUEUE", manager);
        var left = rounds.addShipStatus("ส่งต่อบริษัทขนส่ง", "DELIVERED", manager);
        assertThat(waiting.system()).isFalse();
        assertThat(rounds.shipStatusList(salesActor)).extracting(st -> st.code()).contains(waiting.code(), left.code(), "BY_ROUND", "DELIVERED");

        refusal(() -> rounds.addShipStatus(" รอลูกค้านัดวัน ", "DELIVERED", manager), HttpStatus.CONFLICT);
        refusal(() -> rounds.addShipStatus("ตามรอบรถ", "QUEUE", manager), HttpStatus.CONFLICT);
        refusal(() -> rounds.addShipStatus("   ", "QUEUE", manager), HttpStatus.BAD_REQUEST);
        refusal(() -> rounds.addShipStatus("ชื่อใหม่", "SOMEWHERE", manager), HttpStatus.BAD_REQUEST);
        refusal(() -> rounds.addShipStatus("ชื่อใหม่", "QUEUE", warehouse), HttpStatus.FORBIDDEN);
        refusal(() -> rounds.addShipStatus("ชื่อใหม่", "QUEUE", salesActor), HttpStatus.FORBIDDEN);
        refusal(() -> rounds.updateShipStatus(waiting.code(), "แก้ชื่อ", null, null, warehouse), HttpStatus.FORBIDDEN);

        long[] t = sentRound("IV2612-141E", true);
        long rid = t[1];
        java.util.function.Supplier<th.co.glr.hr.deliverytrip.DeliveryTripDtos.OutboundItem> only = () ->
            trips.outbound("ALL", "IV2612-141E", null, null, "date", "desc", null, null, manager).items().get(0);
        assertThat(rounds.setShipStatus(rid, new DeliveryRequestDtos.ShipStatusRequest(waiting.code(), null, null), manager).shipStatus()).isEqualTo(waiting.code());
        assertThat(only.get().group()).isEqualTo("QUEUE");
        assertThat(only.get().statusLabel()).isEqualTo("รอลูกค้านัดวัน");
        // Goods still to deliver: the delivered-side status is refused, not saved.
        refusal(() -> rounds.setShipStatus(rid, new DeliveryRequestDtos.ShipStatusRequest(left.code(), null, null), manager), HttpStatus.CONFLICT);
        assertThat(only.get().group()).isEqualTo("QUEUE");
        // Recorded in full with her status: delivered, and the status is the one printed.
        rounds.recordDelivery(rid, new th.co.glr.hr.ticket.RoundDeliveryRequest(null, true, null, "คุณลูกค้า", null, null, null, left.code()), manager);
        assertThat(only.get().group()).isEqualTo("DELIVERED");
        assertThat(only.get().statusLabel()).isEqualTo("ส่งต่อบริษัทขนส่ง");
        assertThat(only.get().statusGroup()).isEqualTo("DELIVERED");

        // Used, so the group is fixed; a system status is locked; a free one may still move.
        refusal(() -> rounds.updateShipStatus(left.code(), null, null, "QUEUE", manager), HttpStatus.CONFLICT);
        refusal(() -> rounds.updateShipStatus("BY_ROUND", "แก้", null, null, manager), HttpStatus.CONFLICT);
        refusal(() -> rounds.updateShipStatus(waiting.code(), "ส่งต่อบริษัทขนส่ง", null, null, manager), HttpStatus.CONFLICT);
        var fresh = rounds.addShipStatus("ยังไม่ได้ใช้", "QUEUE", manager);
        assertThat(rounds.updateShipStatus(fresh.code(), "ยังไม่ได้ใช้เลย", false, "DELIVERED", manager))
            .satisfies(st -> { assertThat(st.group()).isEqualTo("DELIVERED"); assertThat(st.active()).isFalse(); });
    }

    @Test
    void backToTheQueue_isRefusedOnceADeliveryIsRecorded_andAllowedForAnImportedRequestThatOnlyHasAStatus() throws Exception {
        UserPrincipal manager = plannerNamed("wh-mgr-141f@glr.co.th");
        var trips = desk();
        long[] recorded = sentRound("IV2612-141F", true);
        rounds.recordDelivery(recorded[1], new th.co.glr.hr.ticket.RoundDeliveryRequest(null, true, null, "คุณลูกค้า", null, null), manager);
        refusal(() -> rounds.setShipStatus(recorded[1], new DeliveryRequestDtos.ShipStatusRequest("BY_ROUND", null, null), manager), HttpStatus.CONFLICT);

        // Imported from the invoice register: no item lines, only a status that says delivered.
        long[] imported = sentRound("IV2612-141G", true);
        jdbc.update("DELETE FROM sales.delivery_request_line WHERE delivery_request_id = :r", Map.of("r", imported[1]));
        jdbc.update("UPDATE sales.delivery_request SET ship_status = 'DELIVERED' WHERE delivery_request_id = :r", Map.of("r", imported[1]));
        assertThat(trips.outbound("DELIVERED", "IV2612-141G", null, null, "date", "desc", null, null, manager).items())
            .singleElement().satisfies(i -> assertThat(i.recordedSource()).isEqualTo("IMPORTED"));
        assertThat(rounds.setShipStatus(imported[1], new DeliveryRequestDtos.ShipStatusRequest("BY_ROUND", null, null), manager).shipStatus())
            .isEqualTo("BY_ROUND");
        assertThat(trips.outbound("QUEUE", "IV2612-141G", null, null, "date", "desc", null, null, manager).items()).hasSize(1);

        // Owner ruling (2026-12-16): the status of an imported request is hers to change both ways, whatever the deal looks like. Here the
        // deal is paid and closed and has a commission; the refusals of an undo do not apply, and stage and commission stay as they are.
        long[] paid = sentRound("IV2612-141P", true);
        jdbc.update("DELETE FROM sales.delivery_request_line WHERE delivery_request_id = :r", Map.of("r", paid[1]));
        jdbc.update("UPDATE sales.delivery_request SET ship_status = 'DELIVERED' WHERE delivery_request_id = :r", Map.of("r", paid[1]));
        jdbc.update("UPDATE sales.ticket SET sales_stage = 'CLOSED_PAID' WHERE ticket_id = :t", Map.of("t", paid[0]));
        long invoiceId = jdbc.queryForObject("INSERT INTO sales.invoice_details (invoice_number, invoice_date, gross_amount, evidence_provenance) VALUES ('IMP-COMM-1', CURRENT_DATE, 1000.00, 'UAT_SEED') RETURNING invoice_id", Map.of(), Long.class);
        jdbc.update("""
            INSERT INTO sales.commission_record (invoice_id, source_ticket_id, sales_rep_id, submitted_by_id, kind, status, payroll_month, actual_received, commissionable_base)
            VALUES (:i, :t, :s, :s, 'SALE', 'APPROVED', date_trunc('month', CURRENT_DATE)::date, 1000.00, 1000.00)""",
            Map.of("i", invoiceId, "t", paid[0], "s", salesActor.id()));
        java.util.function.Supplier<String> stage = () -> jdbc.queryForObject("SELECT sales_stage FROM sales.ticket WHERE ticket_id = :t", Map.of("t", paid[0]), String.class);
        java.util.function.Supplier<String> commission = () -> jdbc.queryForObject("SELECT status FROM sales.commission_record WHERE source_ticket_id = :t", Map.of("t", paid[0]), String.class);
        java.util.function.Supplier<Integer> badge = () -> { var h = trips.home(manager); return h.toCheck().size() + h.toInvoice().size() + h.waiting().size() + h.pickups().size(); };
        int badgeBefore = badge.get();
        rounds.setShipStatus(paid[1], new DeliveryRequestDtos.ShipStatusRequest("BY_ROUND", null, null), manager);
        assertThat(trips.outbound("QUEUE", "IV2612-141P", null, null, "date", "desc", null, null, manager).items()).hasSize(1);
        assertThat(badge.get()).as("in home and the badge").isEqualTo(badgeBefore + 1);
        trips.schedule(new th.co.glr.hr.deliverytrip.DeliveryTripDtos.ScheduleRequest(paid[1], TODAY.plusDays(1), "เช้า", "รถกระบะ (บริษัท)", null), manager);
        assertThat(trips.outbound("QUEUE", "IV2612-141P", null, null, "date", "desc", null, null, manager).items())
            .singleElement().satisfies(i -> assertThat(i.tripId()).as("plannable on a CLOSED_PAID deal").isNotNull());
        var own = rounds.addShipStatus("ส่งต่อตัวแทนลูกค้า P", "DELIVERED", manager);
        rounds.setShipStatus(paid[1], new DeliveryRequestDtos.ShipStatusRequest(own.code(), null, null), manager);
        assertThat(trips.outbound("DELIVERED", "IV2612-141P", null, null, "date", "desc", null, null, manager).items()).hasSize(1);
        assertThat(trips.outbound("QUEUE", "IV2612-141P", null, null, "date", "desc", null, null, manager).items()).isEmpty();
        rounds.setShipStatus(paid[1], new DeliveryRequestDtos.ShipStatusRequest("UNSET", null, null), manager);
        assertThat(trips.outbound("QUEUE", "IV2612-141P", null, null, "date", "desc", null, null, manager).items()).hasSize(1);
        assertThat(stage.get()).as("stage untouched").isEqualTo("CLOSED_PAID");
        assertThat(commission.get()).as("commission untouched").isEqualTo("APPROVED");
        // An imported request already delivered can be cancelled by her too (nothing was recorded); it leaves the queue.
        jdbc.update("UPDATE sales.delivery_request SET ship_status = 'DELIVERED' WHERE delivery_request_id = :r", Map.of("r", paid[1]));
        rounds.setShipStatus(paid[1], new DeliveryRequestDtos.ShipStatusRequest("CANCELLED", "ลูกค้ายกเลิกคำสั่งซื้อ", null), manager);
        assertThat(trips.outbound("DELIVERED", "IV2612-141P", null, null, "date", "desc", null, null, manager).items()).isEmpty();
        assertThat(trips.outbound("QUEUE", "IV2612-141P", null, null, "date", "desc", null, null, manager).items()).isEmpty();
    }

    @Test
    void everyOldShipStatusCodeStaysValidAfterTheStatusTable_andAnUnknownOneIsRefused() throws Exception {
        long[] t = sentRound("IV2612-141H", true);
        assertThat(jdbc.queryForList("SELECT code FROM sales.delivery_ship_status WHERE is_system ORDER BY sort_order", Map.of(), String.class))
            .containsExactly("BY_ROUND", "PICKUP_WAREHOUSE", "PICKUP_SHOWROOM", "DELIVERED", "DAMAGED", "DOC_CORRECTED", "CANCELLED", "OTHER");
        assertThat(jdbc.queryForList("SELECT code FROM sales.delivery_ship_status WHERE grp = 'DELIVERED'", Map.of(), String.class))
            .containsExactly("DELIVERED");
        for (String code : List.of("BY_ROUND", "PICKUP_WAREHOUSE", "PICKUP_SHOWROOM", "DELIVERED", "DAMAGED", "DOC_CORRECTED", "CANCELLED", "OTHER")) {
            assertThat(jdbc.update("UPDATE sales.delivery_request SET ship_status = :c WHERE delivery_request_id = :r", Map.of("c", code, "r", t[1]))).isEqualTo(1);
        }
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> jdbc.update(
            "UPDATE sales.delivery_request SET ship_status = 'NOPE' WHERE delivery_request_id = :r", Map.of("r", t[1])))
            .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
    }

    /** Spec 0030: who reads the ใบกำกับภาษี page, what each reader gets, and that a card's number is always the size of its list. */
    @Test
    void invoicePage_readersSearchRepAndCounts_agreeOnAllThreeLists() throws Exception {
        long ticketId = confirmedDeal();
        jdbc.update("UPDATE sales.quotation SET total_amount = 79500 WHERE ticket_id = :t", Map.of("t", ticketId));
        UserPrincipal issuer = issuer("issuer-page@glr.co.th");
        UserPrincipal account = actor(createEmployee(new EmployeeRepository(jdbc, new EmployeeReferenceRepository(jdbc),
            new EmployeeCodeGenerator(jdbc)), "บัญชี หน้าใบกำกับ", "acct-page@glr.co.th", "AC", "ฝ่ายบัญชี", null), "account");
        long rid = rounds.createDraft(ticketId, null, salesActor).id();
        rounds.send(picked(rid), null, salesActor);
        rounds.forward(rid, warehouse);
        String quotation = rounds.list(ticketId, salesActor).approvedQuotations().get(0).number();
        String deposit = issuedDeposit(ticketId, quotation, "25519.50", "AI-TEST-0001");
        jdbc.update("INSERT INTO sales.import_request (ticket_id, factory_id, factory_name, brand, doc_number, status, import_step, first_issued_date, issue_date, issued_by_id, issued_at)"
            + " SELECT :t, MIN(factory_id), 'โรงงานทดสอบ', 'ทดสอบ', 'IR-TEST-0001', 'ISSUED', 'CONTACTED', CURRENT_DATE, CURRENT_DATE, :u, now() FROM price_catalog.factories",
            Map.of("t", ticketId, "u", salesActor.id()));

        for (UserPrincipal reader : List.of(issuer, account, warehouse)) {
            assertThat(rounds.invoiceQueue(null, null, reader)).as(reader.role()).singleElement().satisfies(q -> {
                assertThat(q.money().state()).isEqualTo("UNPAID");
                assertThat(q.money().amount()).isEqualByComparingTo("59545.50");
                assertThat(q.money().depositAmount()).isEqualByComparingTo("25519.50");
                assertThat(q.money().depositNumber()).isEqualTo(deposit);
                assertThat(q.facts().quotationNumber()).isEqualTo(quotation);
                assertThat(q.facts().irNumber()).isEqualTo("IR-TEST-0001");
                assertThat(q.facts().itemCount()).isPositive();
                assertThat(q.facts().repId()).isEqualTo(salesActor.id());
            });
        }
        assertThat(rounds.list(ticketId, warehouse).rounds().get(0).expected()).as("the round page still hides it").isNull();
        for (UserPrincipal refused : List.of(salesActor, actor(warehouse.id(), "import"))) {
            refusal(() -> rounds.invoiceQueue(null, null, refused), HttpStatus.FORBIDDEN);
            refusal(() -> rounds.issuedInvoices(null, null, null, refused), HttpStatus.FORBIDDEN);
            refusal(() -> rounds.cancelledInvoices(null, null, null, refused), HttpStatus.FORBIDDEN);
            refusal(() -> rounds.invoiceCounts(null, null, refused), HttpStatus.FORBIDDEN);
        }

        // Void one invoice and issue it again: the job is now on ออกแล้ว and ยกเลิก, and off the queue.
        invoice(rid, "IV-PAGE-1", "59545.50", issuer);
        rounds.voidInvoice(rid, new DeliveryRequestDtos.VoidInvoiceRequest("ชื่อผู้ซื้อผิด"), issuer);
        assertThat(rounds.invoiceCounts(null, null, issuer)).satisfies(c -> assertThat(List.of(c.waiting(), c.issued(), c.cancelled())).containsExactly(1, 0, 1));
        invoice(rid, "IV-PAGE-2", "59545.50", issuer);
        String buyer = rounds.issuedInvoices(null, null, null, issuer).items().get(0).buyerName();
        String rep = rounds.invoiceCounts(null, null, issuer).reps().get(0).name();
        for (UserPrincipal reader : List.of(issuer, account, warehouse)) {
            for (String q : List.of(buyer, quotation, "ir-test-0001", rep, rounds.issuedInvoices(null, null, null, issuer).items().get(0).displayCode())) {
                assertThat(rounds.issuedInvoices(q, null, null, reader).items()).as(reader.role() + " " + q).hasSize(1);
                assertThat(rounds.cancelledInvoices(q, salesActor.id(), null, reader).items()).as(reader.role() + " " + q).hasSize(1);
            }
            assertThat(rounds.invoiceCounts("IV-PAGE-1", null, reader)).as("only the cancelled one carries that number")
                .satisfies(c -> assertThat(List.of(c.waiting(), c.issued(), c.cancelled())).containsExactly(0, 0, 1));
            assertThat(rounds.invoiceCounts(null, otherSales.id(), reader))
                .satisfies(c -> assertThat(List.of(c.waiting(), c.issued(), c.cancelled())).containsExactly(0, 0, 0));
            assertThat(rounds.issuedInvoices("100%", null, null, reader).items()).as("a wildcard is text").isEmpty();
        }
        // The slip is the issuer's and account's to open, never the warehouse's; only the issuer is offered a void.
        jdbc.update("""
            INSERT INTO sales.payment_slip (ticket_id, attachment_id, amount, transfer_date, status, submitted_by, source_invoice_number)
            SELECT :t, MAX(attachment_id), 100, CURRENT_DATE, 'PENDING', :u, 'IV-PAGE-2' FROM sales.attachment WHERE ticket_id = :t
            """, Map.of("t", ticketId, "u", salesActor.id()));
        assertThat(rounds.issuedInvoices(null, null, null, issuer).items().get(0)).satisfies(i -> {
            assertThat(i.money().slipId()).isNotNull();
            assertThat(i.money().depositAmount()).isEqualByComparingTo("25519.50");
            assertThat(i.canVoid()).isTrue();
        });
        assertThat(rounds.issuedInvoices(null, null, null, account).items().get(0)).satisfies(i -> {
            assertThat(i.money().slipId()).isNotNull();
            assertThat(i.canVoid()).isFalse();
        });
        assertThat(rounds.issuedInvoices(null, null, null, warehouse).items().get(0)).satisfies(i -> {
            assertThat(i.money().slipId()).isNull();
            assertThat(i.recordedAmount()).isNull();
            assertThat(i.canVoid()).isFalse();
        });
    }

    /** An ISSUED deposit notice of {@code quotation} worth {@code total}, with accounting's AI number. */
    private String issuedDeposit(long ticketId, String quotation, String total, String ai) {
        jdbc.update("UPDATE sales.deposit_notice SET reference = :q, total_payable = :total, ai_number = :ai WHERE deposit_notice_id = :id",
            Map.of("q", quotation, "total", new BigDecimal(total), "ai", ai, "id", issuedNotice(ticketId, "DN-PAGE-1")));
        return ai;
    }

    private void invoice(long rid, String number, String total, UserPrincipal issuer) throws Exception {
        rounds.attachTaxInvoice(rid, new MockMultipartFile("file", number + ".pdf", "application/pdf",
            TaxInvoicePdfReaderTest.pdf("No. " + number, "Grand Total " + total)), issuer);
        rounds.confirmInvoice(rid, new DeliveryRequestDtos.ConfirmInvoiceRequest(number, java.time.LocalDate.now(),
            new BigDecimal(total)), issuer);
    }

    /** A round as it stood before 2026-12-05, when the confirm itself recorded the money: the void must still undo it. */
    private void legacyInvoice(long rid, String number, String total, UserPrincipal issuer) throws Exception {
        rounds.attachTaxInvoice(rid, new MockMultipartFile("file", number + ".pdf", "application/pdf",
            TaxInvoicePdfReaderTest.pdf("No. " + number, "Grand Total " + total)), issuer);
        confirmLegacy(rid, new DeliveryRequestDtos.ConfirmInvoiceRequest(number, java.time.LocalDate.now(), new BigDecimal(total)), issuer);
    }

    private void confirmLegacy(long rid, DeliveryRequestDtos.ConfirmInvoiceRequest request, UserPrincipal issuer) {
        rounds.confirmInvoice(rid, request, issuer);
        TicketRepository tickets = new TicketRepository(jdbc);
        long t = jdbc.queryForObject("SELECT ticket_id FROM sales.delivery_request WHERE delivery_request_id = :r", Map.of("r", rid), Long.class);
        BigDecimal invoiced = jdbc.queryForObject("SELECT SUM(invoice_total) FROM sales.delivery_request WHERE ticket_id = :t", Map.of("t", t), BigDecimal.class);
        BigDecimal paid = tickets.sumPaid(t);
        BigDecimal amount = tickets.payableAmount(t).min(invoiced).subtract(paid).max(BigDecimal.ZERO);
        var before = tickets.expectedSnapshot(t);
        Long receipt = amount.signum() > 0
            ? ticketService.recordTaxInvoiceReceipt(t, amount, request.invoiceDate(), request.invoiceNumber(), issuer) : null;
        jdbc.update("""
            UPDATE sales.delivery_request SET recorded_amount = :a, receipt_id = :p, expected_deltas = CAST(:d AS jsonb),
                   invoiced_at = clock_timestamp() WHERE delivery_request_id = :r
            """, new org.springframework.jdbc.core.namedparam.MapSqlParameterSource().addValue("a", amount).addValue("p", receipt)
            .addValue("d", receipt == null ? null : TicketRepository.expectedDeltasJson(before, tickets.expectedSnapshot(t))).addValue("r", rid));
    }

    private List<String> notices(long employeeId, String type) {
        return jdbc.query("SELECT message FROM hr.notification WHERE employee_id = :e AND type = :t",
            Map.of("e", employeeId, "t", type), (rs, n) -> rs.getString(1));
    }

    @Test
    void salesManagerWithTheAllDocumentsGrant_mayWriteRounds_andOneWithoutStillMayNot() {
        long ticketId = confirmedDeal();
        refusal(() -> rounds.createDraft(ticketId, null, salesManagerActor), HttpStatus.FORBIDDEN);
        jdbc.update("INSERT INTO hr.employee_grant (employee_id, capability) SELECT employee_id, 'MANAGE_ALL_SALES_DOCUMENTS' FROM hr.employee WHERE employee_id = :id ON CONFLICT (employee_id, capability) WHERE revoked_at IS NULL DO NOTHING",
            Map.of("id", salesManagerActor.id()));
        assertThat(rounds.createDraft(ticketId, null, salesManagerActor).status()).isEqualTo("DRAFT");
    }

    @Test
    void files_unknownTypeAndBlankOrOctetStreamTypeAreDecidedByTheExtension_andTheCountIsCapped() {
        long ticketId = confirmedDeal();
        RoundDto draft = rounds.createDraft(ticketId, null, salesActor);
        var xlsx = new MockMultipartFile("file", "sheet.xlsx", "application/octet-stream", new byte[] {1});
        assertThat(rounds.addFile(draft.id(), xlsx, salesActor).files()).singleElement().satisfies(f ->
            assertThat(f.mimeType()).isEqualTo("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"));
        var blank = new MockMultipartFile("file", "photo.heic", null, new byte[] {1});
        assertThat(rounds.addFile(draft.id(), blank, salesActor).files()).hasSize(2);
        refusal(() -> rounds.addFile(draft.id(), new MockMultipartFile("file", "a.pdf", "text/html", new byte[] {1}), salesActor),
            HttpStatus.BAD_REQUEST);
        refusal(() -> rounds.addFile(draft.id(), new MockMultipartFile("file", "noext", null, new byte[] {1}), salesActor),
            HttpStatus.BAD_REQUEST);

        for (int i = 2; i < 30; i++) {
            jdbc.update("INSERT INTO sales.attachment (ticket_id, file_name, file_path, attach_type, uploaded_by, delivery_request_id,"
                + " uploader_side) VALUES (:t, 'f.pdf', '/x/f.pdf', 'OTHER', :u, :r, 'SALES')",
                Map.of("t", ticketId, "u", salesActor.id(), "r", draft.id()));
        }
        refusal(() -> rounds.addFile(draft.id(), new MockMultipartFile("file", "last.pdf", "application/pdf", new byte[] {1}),
            salesActor), HttpStatus.BAD_REQUEST);
    }

    @Test
    void send_notifiesOnlyTheWarehouseManager() {
        EmployeeRepository employees = new EmployeeRepository(jdbc, new EmployeeReferenceRepository(jdbc),
            new EmployeeCodeGenerator(jdbc));
        long actingAsSales = createEmployee(employees, "พนักงานคลัง ขาย", "wh-sales-dr@glr.co.th", "WH", "คลังสินค้า", null);
        jdbc.update("INSERT INTO hr.employee_grant (employee_id, capability) SELECT employee_id, 'CREATE_QUOTATION' FROM hr.employee WHERE employee_id = :id ON CONFLICT (employee_id, capability) WHERE revoked_at IS NULL DO NOTHING", Map.of("id", actingAsSales));
        long manager = createEmployee(employees, "หัวหน้าคลัง ส่งคำขอ", "wh-mgr-send@glr.co.th", "WH", "คลังสินค้า", "ผู้จัดการ");
        issuer("issuer-send@glr.co.th");
        long ticketId = confirmedDeal();
        RoundDto draft = rounds.createDraft(ticketId, null, salesActor);
        rounds.send(picked(draft.id()), null, salesActor);
        List<Long> told = jdbc.queryForList("SELECT employee_id FROM hr.notification WHERE type = 'DELIVERY_REQUEST_SENT'",
            Map.of(), Long.class);
        // Not plain warehouse staff, the invoice issuer, sales managers, account or the sender.
        assertThat(told).containsExactly(manager);
        assertThat(jdbc.queryForObject("SELECT link FROM hr.notification WHERE employee_id = :e AND type = 'DELIVERY_REQUEST_SENT'",
            Map.of("e", manager), String.class)).as("hers opens the job on the ส่งของออก list").startsWith("/fulfilment?leg=out&q=");
    }

    @Test
    void send_storesACopyOfEachSystemDocOnTheRound_andADocumentOfAnotherDealIs400WithNothingStored() {
        long ticketId = confirmedDeal();
        long quotationId = rounds.list(ticketId, salesActor).approvedQuotations().get(0).id();
        long noticeId = issuedNotice(ticketId, "DN-T1");
        when(depositNotices.getPdf(anyLong(), any())).thenReturn(new byte[] {1, 2, 3});
        long otherNotice = issuedNotice(deal(salesActor), "DN-OTHER");

        long rid = rounds.createDraft(ticketId, null, salesActor).id();
        refusal(() -> rounds.send(picked(rid), List.of(new SystemDocRef("QUOTATION", quotationId),
            new SystemDocRef("DEPOSIT_NOTICE", otherNotice)), salesActor), HttpStatus.BAD_REQUEST);
        assertThat(rounds.list(ticketId, salesActor).rounds().get(0).files()).isEmpty();

        RoundDto sent = rounds.send(picked(rid), List.of(new SystemDocRef("QUOTATION", quotationId),
            new SystemDocRef("DEPOSIT_NOTICE", noticeId)), salesActor);
        assertThat(sent.files()).hasSize(2).allSatisfy(f -> {
            assertThat(f.kind()).isEqualTo("SYSTEM_DOC");
            assertThat(f.fileName()).endsWith(".pdf");
        });
        assertThat(sent.files().stream().map(f -> f.fileName()).toList()).contains("DN-T1.pdf");
    }

    @Test
    void aSentQuotationCannotSourceADepositNotice_systemCopiesAreNotExtraFiles_andUntickedChoicesStayOnTheDraft() {
        long ticketId = confirmedDeal();
        assertThat(rounds.list(ticketId, salesActor).approvedQuotations().get(0).depositBlockedReason()).isNull();
        jdbc.update("UPDATE sales.quotation SET doc_status = 'SENT' WHERE ticket_id = :t", Map.of("t", ticketId));
        assertThat(rounds.list(ticketId, salesActor).approvedQuotations().get(0).depositBlockedReason()).isNotBlank();

        long rid = rounds.createDraft(ticketId, null, salesActor).id();
        for (int i = 0; i < 30; i++) {
            jdbc.update("INSERT INTO sales.attachment (ticket_id, file_name, file_path, attach_type, uploaded_by, delivery_request_id,"
                + " uploader_side) VALUES (:t, 'f.pdf', '/x/f.pdf', :k, :u, :r, 'SALES')",
                Map.of("t", ticketId, "k", i == 0 ? "SYSTEM_DOC" : "OTHER", "u", salesActor.id(), "r", rid));
        }
        assertThat(rounds.addFile(rid, new MockMultipartFile("file", "a.pdf", "application/pdf", new byte[] {1}), salesActor)
            .files()).hasSize(31);
        refusal(() -> rounds.addFile(rid, new MockMultipartFile("file", "b.pdf", "application/pdf", new byte[] {1}), salesActor),
            HttpStatus.BAD_REQUEST);

        long noticeId = issuedNotice(ticketId, "DN-U1");
        String key = "DEPOSIT_NOTICE:" + noticeId;
        assertThat(rounds.update(rid, new UpdateRequest(null, "x", List.of(key)), salesActor).untickedDocs())
            .containsExactly(key);
        assertThat(rounds.update(rid, new UpdateRequest(null, "y", null), salesActor).untickedDocs())
            .as("null keeps").containsExactly(key);

        // A well-formed key that is not (or no longer) a candidate is dropped, not refused; malformed, comma, too many are 400.
        long strangerNotice = issuedNotice(deal(salesActor), "DN-STRANGER");
        assertThat(rounds.update(rid, new UpdateRequest(null, "s", List.of(key, "DEPOSIT_NOTICE:" + strangerNotice)), salesActor)
            .untickedDocs()).containsExactly(key);
        for (List<String> bad : List.of(List.of("junk"),
            List.of(key + ",QUOTATION:1"), List.of(key, key, key, key, key, key))) {
            refusal(() -> rounds.update(rid, new UpdateRequest(null, "z", bad), salesActor), HttpStatus.BAD_REQUEST);
        }
    }

    @Test
    void send_refusesANoticeOfAnotherQuotation_andABlankOrPoReferenceWhenTheOrderHasTwoQuotations() {
        long ticketId = confirmedDeal();
        long poNotice = issuedNotice(ticketId, "DN-PO"); // reference 'x': not a quotation number
        when(depositNotices.getPdf(anyLong(), any())).thenReturn(new byte[] {1});
        long rid = rounds.createDraft(ticketId, null, salesActor).id();
        assertThat(rounds.send(picked(rid), List.of(new SystemDocRef("DEPOSIT_NOTICE", poNotice)), salesActor).files())
            .as("one quotation: a PO reference may be attached").hasSize(1);

        long ticket2 = confirmedDeal();
        jdbc.update("""
            INSERT INTO sales.quotation (ticket_id, number, issued_by, origin, doc_status, quotation_version)
            VALUES (:t, 'QT-SECOND-1', :u, 'DEAL_DIRECT', 'APPROVED', 1)
            """, Map.of("t", ticket2, "u", salesActor.id())); // a second approved quotation on the same order
        var two = rounds.list(ticket2, salesActor).approvedQuotations();
        assertThat(two).hasSize(2);
        long n2 = issuedNotice(ticket2, "DN-Q2A");
        jdbc.update("UPDATE sales.deposit_notice SET reference = :n WHERE deposit_notice_id = :id", Map.of("n", two.get(0).number(), "id", n2));
        long po2 = issuedNotice(ticket2, "DN-PO2");
        long onSecond = rounds.createDraft(ticket2, two.get(1).id(), salesActor).id();
        refusal(() -> rounds.send(picked(onSecond), List.of(new SystemDocRef("DEPOSIT_NOTICE", n2)), salesActor), HttpStatus.BAD_REQUEST);
        refusal(() -> rounds.send(picked(onSecond), List.of(new SystemDocRef("DEPOSIT_NOTICE", po2)), salesActor), HttpStatus.BAD_REQUEST);
        assertThat(rounds.send(picked(onSecond), List.of(new SystemDocRef("QUOTATION", two.get(1).id())), salesActor).files()).hasSize(1);
    }

    @Test
    void theRoundNamesTheBuyerOfItsQuotation_notTheDealsHeadlineCustomer() {
        long ticketId = confirmedDeal();
        long rid = rounds.createDraft(ticketId, null, salesActor).id();
        // a round sent before spec 0014 has no pick: it still reads the quotation's buyer
        jdbc.update("UPDATE sales.delivery_request SET status = 'SENT' WHERE delivery_request_id = :id", Map.of("id", rid));
        String headline = rounds.list(ticketId, salesActor).rounds().get(0).customerName();
        assertThat(headline).isNotBlank();

        var buyer = new th.co.glr.hr.customer.CustomerRepository(jdbc).create("บริษัท ผู้ซื้อจริง จำกัด", "0100000000999", "999 ถนนทดสอบ", "สาขา 2", "02-000-0999");
        long partyId = jdbc.queryForObject("INSERT INTO sales.deal_party (ticket_id, customer_id, role, status)"
            + " VALUES (:t, :c, 'BUYER', 'AWARDED') RETURNING party_id", Map.of("t", ticketId, "c", buyer.id()), Long.class);
        jdbc.update("UPDATE sales.quotation SET party_id = :p WHERE quotation_id = :q", Map.of("p", partyId,
            "q", rounds.list(ticketId, salesActor).approvedQuotations().get(0).id()));

        RoundDto round = rounds.list(ticketId, salesActor).rounds().get(0);
        assertThat(round.customerFromDeal()).isFalse();
        assertThat(round.customerName()).isEqualTo("บริษัท ผู้ซื้อจริง จำกัด").isNotEqualTo(headline);
        assertThat(round.taxId()).isEqualTo("0100000000999");
        assertThat(round.branch()).isEqualTo("สาขา 2");
    }

    private long issuedNotice(long ticketId, String number) {
        return jdbc.queryForObject("""
            INSERT INTO sales.deposit_notice (ticket_id, doc_type, version, doc_number, issue_date, status, customer_name,
                customer_address, project_name, reference, currency, deposit_percent, subtotal, deposit_amount,
                vat_percent, vat_amount, total_payable)
            VALUES (:t, 'DEPOSIT_NOTICE', (SELECT COALESCE(MAX(version), 0) + 1 FROM sales.deposit_notice WHERE ticket_id = :t), :n, CURRENT_DATE, 'ISSUED', 'x', 'x', 'x', 'x', 'THB', 0.3, 100, 30, 0.07, 2, 32)
            RETURNING deposit_notice_id
            """, Map.of("t", ticketId, "n", number), Long.class);
    }

    private UserPrincipal issuer(String email) {
        EmployeeRepository employees = new EmployeeRepository(jdbc, new EmployeeReferenceRepository(jdbc),
            new EmployeeCodeGenerator(jdbc));
        long id = createEmployee(employees, "ผู้ออกใบกำกับ ทดสอบ", email, "QC", "คิวซี", null);
        jdbc.update("INSERT INTO hr.employee_grant (employee_id, capability) SELECT employee_id, 'ISSUE_TAX_INVOICE' FROM hr.employee WHERE employee_id = :id ON CONFLICT (employee_id, capability) WHERE revoked_at IS NULL DO NOTHING", Map.of("id", id));
        return actor(id, "employee");
    }

    private String paymentStatus(long ticketId) {
        return jdbc.queryForObject("SELECT payment_status FROM sales.ticket WHERE ticket_id = :t", Map.of("t", ticketId), String.class);
    }

    /** An OPEN expected payment, due the Monday {@code weeksAheadDays} days after this week's. */
    private long expectedRow(long ticketId, String kind, String amount, int daysAhead) {
        return jdbc.queryForObject("""
            INSERT INTO sales.expected_payment (ticket_id, kind, amount, expected_week, created_by)
            VALUES (:t, :k, :a, date_trunc('week', now() AT TIME ZONE 'Asia/Bangkok')::date + :d, :by) RETURNING expected_payment_id
            """, Map.of("t", ticketId, "k", kind, "a", new BigDecimal(amount), "d", daysAhead, "by", salesActor.id()), Long.class);
    }

    private Map<String, Object> expected(long id) {
        return jdbc.queryForMap("SELECT status, received_amount, receipt_id FROM sales.expected_payment WHERE expected_payment_id = :id",
            Map.of("id", id));
    }

    private long procurementStart(BigDecimal deposit) {
        Map<String, Object> base = jdbc.queryForMap("SELECT customer_id, project_id FROM sales.ticket WHERE ticket_id = :t",
            Map.of("t", deal(salesActor)));
        return ticketService.create(new th.co.glr.hr.ticket.CreateTicketRequest("งานเก่า", "NORMAL", null,
            ((Number) base.get("customer_id")).longValue(), ((Number) base.get("project_id")).longValue(), null, null, "OWNER_DIRECT", List.of(), null, null, null, null, null, "PROCUREMENT", deposit, TODAY),
            salesActor).summary().id();
    }

    private String one(String sql, long ticketId) {
        return jdbc.queryForObject(sql, Map.of("t", ticketId), String.class);
    }

    @Test
    void preportal_firstSendOnAnOldDeal_confirmsFromTheQuotation_recordsTheDeposit_andBellsFourAudiences() {
        EmployeeRepository employees = new EmployeeRepository(jdbc, new EmployeeReferenceRepository(jdbc),
            new EmployeeCodeGenerator(jdbc));
        long accountId = createEmployee(employees, "บัญชี ทดสอบก่อนใช้ระบบ", "acct-pp@glr.co.th", "AC", "ฝ่ายบัญชี", null);
        UserPrincipal issuerUser = issuer("qc-pp@glr.co.th");
        long ticketId = deal(salesActor);
        approved(ticketId, draft(), salesActor);
        long rid = rounds.createDraft(ticketId, null, salesActor).id();
        var order = rounds.list(ticketId, salesActor).order();
        assertThat(order.unconfirmed()).as("C1: the sheet knows the lines come at send").isTrue();
        assertThat(order.prePortal()).isFalse();

        // The deposit is required (0 allowed) and cannot exceed the quotation total: nothing is written on a refusal.
        refusal(() -> rounds.send(picked(rid), null, null, null, salesActor), HttpStatus.BAD_REQUEST);
        refusal(() -> rounds.send(picked(rid), null, new BigDecimal("-1"), TODAY, salesActor), HttpStatus.BAD_REQUEST);
        // The date is required with an amount above 0, and is not in the future.
        refusal(() -> rounds.send(picked(rid), null, new BigDecimal("1000.00"), null, salesActor), HttpStatus.BAD_REQUEST);
        refusal(() -> rounds.send(picked(rid), null, new BigDecimal("1000.00"), TODAY.plusDays(1), salesActor), HttpStatus.BAD_REQUEST);
        refusal(() -> rounds.send(picked(rid), null, new BigDecimal("99999999"), TODAY, salesActor), HttpStatus.CONFLICT);
        assertThat(jdbc.queryForObject("SELECT pre_portal FROM sales.ticket WHERE ticket_id = :t", Map.of("t", ticketId), Boolean.class)).isFalse();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM sales.payment_receipt WHERE ticket_id = :t", Map.of("t", ticketId), Long.class)).isZero();

        RoundDto sent = rounds.send(picked(rid), null, new BigDecimal("1000.00"), TODAY.minusDays(3), salesActor);
        assertThat(sent.status()).isEqualTo("SENT");
        assertThat(sent.lines()).isNotEmpty();
        assertThat(rounds.list(ticketId, salesActor).order().prePortal()).isTrue();
        assertThat(one("SELECT sales_stage FROM sales.ticket WHERE ticket_id = :t", ticketId)).isEqualTo("DELIVERY_SCHEDULING");
        assertThat(eventKinds(ticketId)).contains("DEAL_PROMOTED_FROM_QUOTATION");
        // ONE DEPOSIT receipt, source PRE_PORTAL, by the rep; the policy is NOT_REQUIRED so no gate waits for a deposit.
        assertThat(jdbc.queryForMap("SELECT kind, amount, source, recorded_by FROM sales.payment_receipt WHERE ticket_id = :t",
            Map.of("t", ticketId))).containsEntry("kind", "DEPOSIT").containsEntry("source", "PRE_PORTAL")
            .containsEntry("recorded_by", salesActor.id()).extracting(m -> m.get("amount")).isEqualTo(new BigDecimal("1000.00"));
        assertThat(jdbc.queryForObject("SELECT (received_at AT TIME ZONE 'Asia/Bangkok')::date FROM sales.payment_receipt WHERE ticket_id = :t",
            Map.of("t", ticketId), java.time.LocalDate.class)).as("received on the date the rep gave").isEqualTo(TODAY.minusDays(3));
        assertThat(one("SELECT deposit_policy FROM sales.ticket WHERE ticket_id = :t", ticketId)).isEqualTo("NOT_REQUIRED");
        // C2: account, sales manager, the warehouse (no warehouse manager exists, so every warehouse person) and the issuer.
        assertThat(notices(accountId, "DEAL_PRE_PORTAL")).hasSize(1);
        assertThat(notices(salesManagerActor.id(), "DEAL_PRE_PORTAL")).hasSize(1);
        assertThat(notices(warehouseEmployeeId, "DEAL_PRE_PORTAL")).hasSize(1);
        assertThat(notices(issuerUser.id(), "DEAL_PRE_PORTAL")).hasSize(1);
        assertThat(notices(salesActor.id(), "DEAL_PRE_PORTAL")).isEmpty();
    }

    @Test
    void preportal_bellGoesToTheWarehouseManagerOnly_notTheAssistantManagerNorStaff() {
        EmployeeRepository employees = new EmployeeRepository(jdbc, new EmployeeReferenceRepository(jdbc),
            new EmployeeCodeGenerator(jdbc));
        long manager = createEmployee(employees, "หัวหน้าคลัง ทดสอบ", "wh-mgr-dr@glr.co.th", "WH", "คลังสินค้า", "ผู้จัดการ");
        long assistant = createEmployee(employees, "ผู้ช่วยคลัง ทดสอบ", "wh-asst-dr@glr.co.th", "WH", "คลังสินค้า", "ผู้ช่วยผู้จัดการ");
        long ticketId = deal(salesActor);
        approved(ticketId, draft(), salesActor);
        rounds.send(picked(rounds.createDraft(ticketId, null, salesActor).id()), null, BigDecimal.ZERO, null, salesActor);
        assertThat(notices(manager, "DEAL_PRE_PORTAL")).hasSize(1);
        assertThat(notices(assistant, "DEAL_PRE_PORTAL")).isEmpty();
        assertThat(notices(warehouseEmployeeId, "DEAL_PRE_PORTAL")).isEmpty();
    }

    @Test
    void preportal_anOldDealWithPreliminaryLines_stillAsksTheDepositAndSends() {
        long ticketId = deal(salesActor);
        jdbc.update("INSERT INTO sales.ticket_item (ticket_id, brand, qty, qty_from_stock, sort_order) VALUES (:t, 'SCG', 5, 0, 0)",
            Map.of("t", ticketId));
        approved(ticketId, draft(), salesActor);
        long rid = rounds.createDraft(ticketId, null, salesActor).id();
        assertThat(rounds.list(ticketId, salesActor).order().unconfirmed()).as("N-I1: the sheet asks for the deposit send requires").isTrue();
        assertThat(rounds.send(picked(rid), null, BigDecimal.ZERO, null, salesActor).status()).isEqualTo("SENT");
        assertThat(rounds.list(ticketId, salesActor).order().prePortal()).isTrue();
    }

    @Test
    void preportal_anOldDealWhoseTicketIsPastDraft_sendsItsFirstRequest_keepingItsStatus() {
        long ticketId = deal(salesActor);
        approved(ticketId, draft(), salesActor);
        jdbc.update("UPDATE sales.ticket SET status = 'submitted' WHERE ticket_id = :t", Map.of("t", ticketId));
        long rid = rounds.createDraft(ticketId, null, salesActor).id();
        assertThat(rounds.send(picked(rid), null, BigDecimal.ZERO, null, salesActor).status()).isEqualTo("SENT");
        assertThat(one("SELECT status FROM sales.ticket WHERE ticket_id = :t", ticketId)).isEqualTo("submitted");
        assertThat(rounds.list(ticketId, salesActor).order().prePortal()).isTrue();
    }

    @Test
    void preportal_startAtProcurement_needsTheDeposit_andTheImplicitConfirmDoesNotRefuseTheCeo() {
        refusal(() -> procurementStart(null), HttpStatus.BAD_REQUEST);
        long made = procurementStart(new BigDecimal("0"));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM sales.payment_receipt WHERE ticket_id = :t", Map.of("t", made), Long.class))
            .as("0 writes nothing").isZero();
        long withDeposit = procurementStart(new BigDecimal("500"));
        assertThat(jdbc.queryForMap("SELECT pre_portal, sales_stage FROM sales.ticket WHERE ticket_id = :t", Map.of("t", withDeposit)))
            .containsEntry("pre_portal", true).containsEntry("sales_stage", "PROCUREMENT");
        assertThat(one("SELECT source FROM sales.payment_receipt WHERE ticket_id = :t", withDeposit)).isEqualTo("PRE_PORTAL");

        // The first IR / deposit notice / remaining invoice / request all confirm through this bean, authorised on the outer
        // action: the CEO (not an edit-role holder of the quotation) is not refused, the stage stays, the policy follows.
        EmployeeRepository employees = new EmployeeRepository(jdbc, new EmployeeReferenceRepository(jdbc),
            new EmployeeCodeGenerator(jdbc));
        UserPrincipal ceo = actor(createEmployee(employees, "ผู้บริหาร ก่อนใช้ระบบ", "ceo-pp@glr.co.th", "MD", "ผู้บริหาร", null), "ceo");
        approved(withDeposit, draft(), salesActor);
        var bean = new th.co.glr.hr.deliveryrequest.PrePortal(new TicketRepository(jdbc), new DeliveryRequestRepository(jdbc),
            quotationService, ticketService);
        bean.ensureOrderConfirmed(withDeposit, null, ceo);
        assertThat(eventKinds(withDeposit)).contains("DEAL_PROMOTED_FROM_QUOTATION");
        assertThat(one("SELECT sales_stage FROM sales.ticket WHERE ticket_id = :t", withDeposit)).isEqualTo("PROCUREMENT");
        assertThat(one("SELECT deposit_policy FROM sales.ticket WHERE ticket_id = :t", withDeposit)).isEqualTo("NOT_REQUIRED");

        // A deposit above the quotation total is refused at the confirm (account corrects with an ADJUSTMENT).
        long tooMuch = procurementStart(new BigDecimal("99999999"));
        approved(tooMuch, draft(), salesActor);
        refusal(() -> bean.ensureOrderConfirmed(tooMuch, null, ceo), HttpStatus.CONFLICT);
        // N-I2: the cap is on the net money received, so account's ADJUSTMENT is the way out (and nothing else was written).
        new TicketRepository(jdbc).insertPaymentReceipt(tooMuch, "ADJUSTMENT", new BigDecimal("99999998"), salesActor.id(), null,
            "ปรับยอด", null, null);
        bean.ensureOrderConfirmed(tooMuch, null, ceo);
        assertThat(eventKinds(tooMuch)).contains("DEAL_PROMOTED_FROM_QUOTATION");
    }

    private long confirmedDeal() {
        long ticketId = deal(salesActor);
        DealQuotationDtos.DealQuotationDto quote = approved(ticketId, draft(), salesActor);
        quotationService.confirmOrderFromDirectQuotation(quote.id(), salesActor, Set.of());
        return ticketId;
    }

    // ── The order confirmation undo and the issuer's send back must answer in Thai, never with a database error ──

    private void assertUndoConfirmationRefused(long ticketId, String messagePart) {
        long quotationId = rounds.list(ticketId, salesActor).approvedQuotations().get(0).id();
        assertThat(refusal(() -> transactional(quotationService).undoOrderConfirmation(quotationId, null, null, salesActor),
            HttpStatus.CONFLICT).getMessage()).contains(messagePart);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM sales.delivery_request WHERE ticket_id = :t", Map.of("t", ticketId), Integer.class)).isEqualTo(1);
    }

    @Test
    void undoConfirmation_isRefusedOnceAGoodsIssuePaperExists_evenACancelledOne() {
        UserPrincipal manager = plannerNamed("wh-mgr-undo-gi@glr.co.th");
        var gi = transactional(new th.co.glr.hr.goodsissue.GoodsIssueService(new th.co.glr.hr.goodsissue.GoodsIssueRepository(jdbc),
            ticketService, rounds, new th.co.glr.hr.auth.EmployeeAuthRepository(jdbc), new th.co.glr.hr.ticket.TicketRepository(jdbc)));
        long ticketId = confirmedDeal();
        long rid = rounds.createDraft(ticketId, null, salesActor).id();
        rounds.send(picked(rid), null, salesActor);
        long paper = gi.issue(gi.prefill(rid, manager), manager).id();
        assertUndoConfirmationRefused(ticketId, "ใบจ่ายสินค้า");

        gi.cancel(paper, "ออกผิดรอบส่งของ", manager);
        assertUndoConfirmationRefused(ticketId, "ใบจ่ายสินค้า");
    }

    @Test
    void undoConfirmation_isRefusedWhenAnUndoneDeliveryIsArchived() {
        UserPrincipal manager = plannerNamed("wh-mgr-undo-arch@glr.co.th");
        UserPrincipal issuer = issuer("issuer-undo-arch@glr.co.th");
        long ticketId = confirmedDeal();
        long rid = rounds.createDraft(ticketId, null, salesActor).id();
        rounds.send(picked(rid), null, salesActor);
        rounds.forward(rid, warehouse);
        rounds.recordDelivery(rid, new th.co.glr.hr.ticket.RoundDeliveryRequest(null, true, null, "คุณลูกค้า", null, "ส่งก่อนออกใบกำกับ"), manager);
        rounds.undoLatestDelivery(rid, manager);
        rounds.sendBackForwarded(rid, new DeliveryRequestDtos.IssuerReturnRequest("ยอดไม่ตรง"), issuer);

        assertUndoConfirmationRefused(ticketId, "ยกเลิกการบันทึกส่งของ");
    }

    @Test
    void issuerSendBack_isRefusedWhileAnotherRequestOfTheJobIsOpen() throws Exception {
        UserPrincipal issuer = issuer("issuer-back-open@glr.co.th");
        long ticketId = confirmedDeal();
        long first = rounds.createDraft(ticketId, null, salesActor).id();
        rounds.send(picked(first), null, salesActor);
        jdbc.update("UPDATE sales.delivery_request_line SET qty = qty / 2 WHERE delivery_request_id = :id", Map.of("id", first));
        rounds.forward(first, warehouse);
        invoice(first, "IV2612-OPEN1", "1000", issuer);
        rounds.createDraft(ticketId, null, salesActor);
        rounds.voidInvoice(first, new DeliveryRequestDtos.VoidInvoiceRequest("ชื่อผิด"), issuer);

        assertThat(refusal(() -> rounds.sendBackForwarded(first, new DeliveryRequestDtos.IssuerReturnRequest("ชื่อผิด"), issuer),
            HttpStatus.CONFLICT).getMessage()).contains("ครั้งที่ 2");
    }

    // ── spec 0014: the tax invoice customer of each round ──────────────────────────────────

    /** AC-11: one row per document name, marked when it is not the job's customer; a draft round is sales' own. */
    @Test
    void financeNames_listEveryDocumentsName_andMarkTheOnesThatAreNotTheJobsCustomer() {
        long ticketId = confirmedDeal();
        var tickets = new TicketRepository(jdbc);
        var finance = new th.co.glr.hr.finance.FinanceDealService(tickets, new th.co.glr.hr.finance.FinanceDealRepository(jdbc),
            new th.co.glr.hr.deposit.DepositNoticeRepository(jdbc), new th.co.glr.hr.deposit.RemainingInvoiceRepository(jdbc),
            new AttachmentRepository(jdbc), ticketService, null, null, rounds,
            new th.co.glr.hr.paymentreversal.PaymentReversalService(
                new th.co.glr.hr.paymentreversal.PaymentReversalRepository(jdbc), tickets, null, null),
            new th.co.glr.hr.paymentreversal.PaymentReversalRepository(jdbc));
        UserPrincipal ceo = actor(salesActor.id(), "ceo");
        long deal = dealCustomerId(ticketId);
        String dealName = tickets.findSummaryById(ticketId).orElseThrow().customerName();
        var quotation = rounds.list(ticketId, salesActor).approvedQuotations().get(0);
        long party = customerNamed("บริษัท ผู้ซื้อในใบเสนอ จำกัด", "0100000000111");
        long addressee = customerNamed("บริษัท ผู้จ่ายมัดจำ จำกัด", "0100000000222");
        long invoicee = customerNamed("บริษัท ชื่อบนใบกำกับ จำกัด", "0100000000333");
        long rid = rounds.createDraft(ticketId, null, salesActor).id();
        addressQuotation(ticketId, quotation.id(), party);
        long notice = issuedNotice(ticketId, "DN-FIN-1");
        jdbc.update("UPDATE sales.deposit_notice SET reference = :n, addressee_customer_id = :c, customer_name = :name"
            + " WHERE deposit_notice_id = :id", Map.of("n", quotation.number(), "c", addressee, "name", "บริษัท ผู้จ่ายมัดจำ จำกัด", "id", notice));
        // เรียน back on the job's customer (not marked), and one with no เรียน: the quotation's customer (marked)
        remainingInvoice(ticketId, quotation.id(), "GLR-T1", dealName, deal, null);
        remainingInvoice(ticketId, quotation.id(), "GLR-T2", "บริษัท ผู้ซื้อในใบเสนอ จำกัด", null, rid); // the round's own

        assertThat(finance.get(ticketId, ceo).documentNames())
            .extracting(n -> n.kind() + "|" + n.label() + "|" + n.name() + "|" + n.differsFromDeal())
            .as("a DRAFT round is not listed")
            .containsExactly(
                "QUOTATION|" + quotation.number() + "|บริษัท ผู้ซื้อในใบเสนอ จำกัด|true",
                "DEPOSIT_NOTICE|DN-FIN-1|บริษัท ผู้จ่ายมัดจำ จำกัด|true",
                "REMAINING_INVOICE|GLR-T1|" + dealName + "|false",
                "REMAINING_INVOICE|GLR-T2|บริษัท ผู้ซื้อในใบเสนอ จำกัด|true");

        // a round past DRAFT with no pick (sent before the pick existed) reads today's derived buyer: the newest document of the quotation has no เรียน, so its customer
        jdbc.update("UPDATE sales.delivery_request SET status = 'SENT' WHERE delivery_request_id = :id", Map.of("id", rid));
        assertThat(roundNames(finance.get(ticketId, ceo))).containsExactly("คำขอส่งของ ครั้งที่ 1|บริษัท ผู้ซื้อในใบเสนอ จำกัด|true");

        // the pick of the job's customer is not marked
        jdbc.update("UPDATE sales.delivery_request SET invoice_customer_id = :c, invoice_customer_source = 'DEAL'"
            + " WHERE delivery_request_id = :id", Map.of("c", deal, "id", rid));
        assertThat(roundNames(finance.get(ticketId, ceo))).singleElement().asString().startsWith("คำขอส่งของ ครั้งที่ 1|").endsWith("|false");

        // invoiced: labelled by its tax invoice number, named by the frozen copy
        jdbc.update("UPDATE sales.delivery_request SET status = 'INVOICED', invoice_number = 'IV-TEST-1', invoice_date = CURRENT_DATE,"
            + " invoice_total = 1, invoice_customer_id = :c, invoice_customer_name = 'บริษัท ชื่อที่แช่แข็ง จำกัด'"
            + " WHERE delivery_request_id = :id", Map.of("c", invoicee, "id", rid));
        assertThat(roundNames(finance.get(ticketId, ceo))).containsExactly("IV-TEST-1|บริษัท ชื่อที่แช่แข็ง จำกัด|true");
    }

    private static List<String> roundNames(th.co.glr.hr.finance.FinanceDealDto dto) {
        return dto.documentNames().stream().filter(n -> "DELIVERY_ROUND".equals(n.kind()))
            .map(n -> n.label() + "|" + n.name() + "|" + n.differsFromDeal()).toList();
    }

    private void remainingInvoice(long ticketId, long quotationId, String number, String name, Long addresseeCustomerId,
            Long roundId) {
        jdbc.update("""
            INSERT INTO sales.remaining_invoice (ticket_id, customer_quotation_id, base_number, doc_number, status,
                issued_at, customer_name, addressee_customer_id, delivery_request_id)
            VALUES (:t, :q, :n, :n, 'ISSUED', now(), :name, :c, :r)
            """, new org.springframework.jdbc.core.namedparam.MapSqlParameterSource("t", ticketId).addValue("q", quotationId)
            .addValue("n", number).addValue("name", name).addValue("c", addresseeCustomerId).addValue("r", roundId));
    }

    private static final String PICK_FIRST = "เลือกลูกค้าที่จะออกใบกำกับภาษีก่อนส่ง";

    private static UpdateRequest invoicePick(Long customerId, String source) {
        return new UpdateRequest(null, null, null, null, null, null, null, customerId, source, null);
    }

    @Test
    void shippingReport_listsSentRoundsWithoutDrafts_filtersThem_andReadsPerRole() throws java.io.IOException {
        long ticketId = confirmedDeal();
        long rid = rounds.createDraft(ticketId, null, salesActor).id();
        assertThat(rounds.report(null, null, null, null, null, null, warehouse).items()).as("a draft is not listed").isEmpty();
        refusal(() -> rounds.detail(rid, warehouse), HttpStatus.NOT_FOUND);
        rounds.send(picked(rid), null, salesActor);
        jdbc.update("UPDATE sales.delivery_request SET planned_ship_date = :d WHERE delivery_request_id = :id", Map.of("d", TODAY.plusDays(3), "id", rid));
        var all = rounds.report(null, null, null, null, null, null, warehouse);
        assertThat(all.total()).isEqualTo(1);
        assertThat(all.items().get(0)).satisfies(i -> {
            assertThat(i.deliveryRequestId()).isEqualTo(rid);
            assertThat(i.shipDate()).isEqualTo(TODAY.plusDays(3));
            assertThat(i.shipStatus()).as("none chosen yet").isNull();
            assertThat(i.correctionCount()).isZero();
        });
        assertThat(rounds.report(null, null, "UNSET", null, null, null, warehouse).total()).isEqualTo(1);
        assertThat(rounds.report(null, null, "", null, null, null, warehouse).total()).as("an empty status filters nothing").isEqualTo(1);
        assertThat(rounds.report(null, null, "BY_ROUND", null, null, null, warehouse).total()).isZero();
        jdbc.update("UPDATE sales.delivery_request SET ship_status = 'DOC_CORRECTED', ship_remark = 'โทรก่อนถึง' WHERE delivery_request_id = :id", Map.of("id", rid));
        jdbc.update("INSERT INTO sales.delivery_request_event (delivery_request_id, kind, ship_status, reason, actor_id, actor_name) VALUES (:id, 'DOC_CORRECTION', NULL, 'แก้ไขเลขที่ใบกำกับ', :a, 'x')", Map.of("id", rid, "a", warehouse.id()));
        assertThat(rounds.report(null, null, "DOC_CORRECTED", null, null, null, warehouse).items()).singleElement().satisfies(i -> {
            assertThat(i.correctionCount()).isEqualTo(1);
            assertThat(i.shipRemark()).isEqualTo("โทรก่อนถึง");
        });
        assertThat(rounds.report(null, null, "UNSET", null, null, null, warehouse).total()).as("a chosen status leaves UNSET").isZero();
        assertThat(rounds.report(TODAY.plusDays(1), null, null, null, null, null, warehouse).total()).as("requested before the range").isZero();
        assertThat(rounds.report(null, null, null, "zzz-no-match", null, null, warehouse).total()).isZero();
        // The owning rep reads it, another rep sees none of it, import and a role with no business there are refused.
        assertThat(rounds.report(null, null, null, null, null, null, salesActor).total()).isEqualTo(1);
        assertThat(rounds.report(null, null, null, null, null, null, otherSales).total()).isZero();
        refusal(() -> rounds.report(null, null, null, null, null, null, actor(warehouse.id(), "import")), HttpStatus.FORBIDDEN);
        refusal(() -> rounds.report(null, null, null, null, null, null, actor(warehouse.id(), "employee")), HttpStatus.FORBIDDEN);

        // S4, the round page: the same readers and row rule; the warehouse gets the state of payment but no amount.
        jdbc.update("UPDATE sales.delivery_request SET status = 'INVOICED', invoice_number = 'IV-DETAIL-1', invoice_date = CURRENT_DATE,"
            + " invoice_total = 1234, payment_state = 'PAID' WHERE delivery_request_id = :id", Map.of("id", rid));
        var seenByWarehouse = rounds.detail(rid, warehouse);
        assertThat(seenByWarehouse.round().invoice().total()).as("the invoice total for the warehouse too").isEqualByComparingTo("1234");
        assertThat(seenByWarehouse.round().invoice().receiptId()).as("no receipt for the warehouse").isNull();
        assertThat(seenByWarehouse.paymentState()).isEqualTo("PAID");
        assertThat(seenByWarehouse.events()).singleElement().satisfies(e -> assertThat(e.kind()).isEqualTo("DOC_CORRECTION"));
        assertThat(seenByWarehouse.canAttachProof()).isTrue();
        var seenByOwner = rounds.detail(rid, salesActor);
        assertThat(seenByOwner.round().invoice().total()).isEqualByComparingTo("1234");
        assertThat(seenByOwner.round().canSetShipStatus()).as("request #141: the status is the planner's, the owner only reads it").isFalse();
        assertThat(seenByOwner.round().canCancelShip()).isFalse();
        assertThat(seenByWarehouse.round().canSetShipStatus()).isTrue();
        refusal(() -> rounds.detail(rid, otherSales), HttpStatus.FORBIDDEN);
        refusal(() -> rounds.detail(rid, actor(warehouse.id(), "import")), HttpStatus.FORBIDDEN);

        // Spec 0023 p10: a wrong proof is replaced, then removed; each old file stays on the round, marked removed, and each
        // step is one history row on the round and one on the job.
        long wrong = rounds.addFile(rid, new MockMultipartFile("file", "wrong.jpg", "image/jpeg", new byte[] {1}), warehouse).files().stream()
            .filter(f -> "DELIVERY_PROOF".equals(f.kind())).findFirst().orElseThrow().attachmentId();
        refusal(() -> rounds.removeProof(rid, wrong, otherSales), HttpStatus.FORBIDDEN);
        var replaced = rounds.replaceProof(rid, new MockMultipartFile("file", "right.jpg", "image/jpeg", new byte[] {2}), wrong, warehouse);
        assertThat(replaced.files()).extracting(f -> f.fileName() + ":" + f.kind())
            .contains("wrong.jpg:DELIVERY_PROOF_REMOVED", "right.jpg:DELIVERY_PROOF");
        refusal(() -> rounds.removeProof(rid, wrong, warehouse), HttpStatus.CONFLICT);
        long right = replaced.files().stream().filter(f -> "DELIVERY_PROOF".equals(f.kind())).findFirst().orElseThrow().attachmentId();
        assertThat(rounds.removeProof(rid, right, salesActor).files()).extracting(f -> f.kind())
            .doesNotContain("DELIVERY_PROOF").contains("DELIVERY_PROOF_REMOVED");
        assertThat(rounds.detail(rid, warehouse).events()).extracting(e -> e.kind()).endsWith("PROOF_REPLACED", "PROOF_REMOVED");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM sales.ticket_event WHERE ticket_id = :t AND kind = 'DELIVERY_PROOF_CHANGED'",
            Map.of("t", ticketId), Integer.class)).isEqualTo(2);

        // p12: the export holds the report's rows in the team's columns; every reader, the warehouse too, gets the stored invoice total.
        try (var book = new org.apache.poi.xssf.usermodel.XSSFWorkbook(new java.io.ByteArrayInputStream(rounds.exportReport(null, null, null, null, salesActor).workbook()))) {
            var row = book.getSheetAt(0).getRow(1);
            assertThat(row.getCell(8).getStringCellValue()).isEqualTo("IV-DETAIL-1");
            assertThat(row.getCell(10).getNumericCellValue()).isEqualTo(1234.0);
        }
        try (var book = new org.apache.poi.xssf.usermodel.XSSFWorkbook(new java.io.ByteArrayInputStream(rounds.exportReport(null, null, null, null, warehouse).workbook()))) {
            assertThat(book.getSheetAt(0).getRow(1).getCell(10).getNumericCellValue()).isEqualTo(1234.0);
        }
        refusal(() -> rounds.exportReport(null, null, null, null, actor(warehouse.id(), "import")), HttpStatus.FORBIDDEN);
    }

    /** What a rep does before sending: the job's own customer, unless the round already has a pick. */
    private long picked(long rid) {
        jdbc.update("""
            UPDATE sales.delivery_request r SET invoice_customer_id = t.customer_id, invoice_customer_source = 'DEAL'
              FROM sales.ticket t WHERE t.ticket_id = r.ticket_id AND r.delivery_request_id = :id
               AND r.invoice_customer_id IS NULL AND r.status IN ('DRAFT', 'RETURNED')
            """, Map.of("id", rid));
        return rid;
    }

    private long customerNamed(String name, String taxId) {
        return new th.co.glr.hr.customer.CustomerRepository(jdbc).create(name, taxId, "1 ถนนทดสอบ", "สำนักงานใหญ่", "02-000-0001").id();
    }

    private long dealCustomerId(long ticketId) {
        return jdbc.queryForObject("SELECT customer_id FROM sales.ticket WHERE ticket_id = :t", Map.of("t", ticketId), Long.class);
    }

    /** Addresses the quotation to a BUYER party of {@code customerId}. */
    private void addressQuotation(long ticketId, long quotationId, long customerId) {
        long partyId = jdbc.queryForObject("INSERT INTO sales.deal_party (ticket_id, customer_id, role, status)"
            + " VALUES (:t, :c, 'BUYER', 'AWARDED') RETURNING party_id", Map.of("t", ticketId, "c", customerId), Long.class);
        jdbc.update("UPDATE sales.quotation SET party_id = :p WHERE quotation_id = :q", Map.of("p", partyId, "q", quotationId));
    }

    private void noticeAddressedTo(long ticketId, String quotationNumber, long customerId, String number) {
        long id = issuedNotice(ticketId, number);
        jdbc.update("UPDATE sales.deposit_notice SET reference = :n, addressee_customer_id = :c WHERE deposit_notice_id = :id",
            Map.of("n", quotationNumber, "c", customerId, "id", id));
    }

    private Map<String, Object> pickRow(long rid) {
        return jdbc.queryForMap("SELECT status, invoice_customer_id, invoice_customer_source, delivery_address,"
            + " delivery_contacts::text AS delivery_contacts FROM sales.delivery_request"
            + " WHERE delivery_request_id = :id", Map.of("id", rid));
    }

    @Test
    void invoiceName_nothingIsPreselected_choicesComeFromTheJobsNames_andSendNeedsAPick() {
        long ticketId = confirmedDeal();
        long deal = dealCustomerId(ticketId);
        RoundDto draft = rounds.createDraft(ticketId, null, salesActor);
        assertThat(draft.invoiceCustomerId()).isNull();
        assertThat(draft.customerName()).as("no buyer line before a pick").isNull();
        assertThat(draft.taxId()).isNull();
        assertThat(draft.invoiceNameChoices()).extracting(c -> c.customerId() + ":" + c.source()).containsExactly(deal + ":DEAL");

        var quotation = rounds.list(ticketId, salesActor).approvedQuotations().get(0);
        long party = customerNamed("บริษัท ผู้ซื้อในใบเสนอ จำกัด", "0100000000111");
        long addressee = customerNamed("คุณ ผู้รับใบแจ้งยอด", "1100000000222");
        addressQuotation(ticketId, quotation.id(), party);
        noticeAddressedTo(ticketId, quotation.number(), addressee, "DN-0014-A");
        assertThat(rounds.list(ticketId, salesActor).rounds().get(0).invoiceNameChoices())
            .extracting(c -> c.customerId() + ":" + c.source())
            .containsExactly(deal + ":DEAL", party + ":QUOTATION", addressee + ":DEPOSIT_NOTICE");
        // two sources, one customer: shown once
        jdbc.update("UPDATE sales.deposit_notice SET addressee_customer_id = :c WHERE ticket_id = :t", Map.of("c", deal, "t", ticketId));
        assertThat(rounds.list(ticketId, salesActor).rounds().get(0).invoiceNameChoices())
            .extracting(c -> c.source()).containsExactly("DEAL", "QUOTATION");

        assertThat(refusal(() -> rounds.send(draft.id(), null, salesActor), HttpStatus.CONFLICT).getMessage()).isEqualTo(PICK_FIRST);
        assertThat(pickRow(draft.id()).get("status")).isEqualTo("DRAFT");

        RoundDto chosen = rounds.update(draft.id(), invoicePick(addressee, "LIST"), salesActor);
        assertThat(chosen.invoiceCustomerId()).isEqualTo(addressee);
        assertThat(chosen.invoiceCustomerSource()).isEqualTo("LIST");
        assertThat(chosen.customerName()).isEqualTo("คุณ ผู้รับใบแจ้งยอด");
        assertThat(chosen.taxId()).isEqualTo("1100000000222");
        assertThat(chosen.branch()).as("a person has no branch").isNull();
        assertThat(chosen.customerAddress()).isEqualTo("1 ถนนทดสอบ");
        assertThat(chosen.customerFromDeal()).isFalse();
        // a save that says nothing about the pick keeps it; the clear flag removes it
        assertThat(rounds.update(draft.id(), new UpdateRequest(null, "x", null), salesActor).invoiceCustomerId()).isEqualTo(addressee);
        assertThat(rounds.update(draft.id(), new UpdateRequest(null, null, null, null, null, null, null, null, null, true), salesActor)
            .invoiceCustomerId()).isNull();
        refusal(() -> rounds.update(draft.id(), invoicePick(999_999_999L, "LIST"), salesActor), HttpStatus.BAD_REQUEST);
        refusal(() -> rounds.update(draft.id(), invoicePick(party, "GUESS"), salesActor), HttpStatus.BAD_REQUEST);
        refusal(() -> rounds.update(draft.id(), invoicePick(party, null), salesActor), HttpStatus.BAD_REQUEST);

        rounds.update(draft.id(), invoicePick(party, "QUOTATION"), salesActor);
        RoundDto sent = rounds.send(draft.id(), null, salesActor);
        assertThat(sent.status()).isEqualTo("SENT");
        assertThat(sent.branch()).isEqualTo("สำนักงานใหญ่");
        assertThat(sent.invoiceNameChoices()).as("choices only while editable").isEmpty();
        // only DRAFT and RETURNED take a change
        for (String status : List.of("SENT", "FORWARDED", "INVOICED")) {
            jdbc.update("UPDATE sales.delivery_request SET status = :s WHERE delivery_request_id = :id", Map.of("s", status, "id", draft.id()));
            refusal(() -> rounds.update(draft.id(), invoicePick(deal, "DEAL"), salesActor), HttpStatus.CONFLICT);
        }
        assertThat(pickRow(draft.id()).get("invoice_customer_id")).isEqualTo(party);
        jdbc.update("UPDATE sales.delivery_request SET status = 'RETURNED' WHERE delivery_request_id = :id", Map.of("id", draft.id()));
        assertThat(rounds.update(draft.id(), invoicePick(deal, "DEAL"), salesActor).invoiceCustomerId()).isEqualTo(deal);
    }

    @Test
    void invoiceName_aPreviousRoundOfThisJobIsOffered() {
        long ticketId = confirmedDeal();
        long other = customerNamed("บริษัท รอบก่อน จำกัด", "0100000000333");
        long first = rounds.createDraft(ticketId, null, salesActor).id();
        rounds.update(first, invoicePick(other, "LIST"), salesActor);
        rounds.send(first, null, salesActor);
        jdbc.update("UPDATE sales.delivery_request_line SET qty = qty / 2 WHERE delivery_request_id = :id", Map.of("id", first));
        jdbc.update("UPDATE sales.delivery_request SET status = 'INVOICED' WHERE delivery_request_id = :id", Map.of("id", first));
        RoundDto second = rounds.createDraft(ticketId, null, salesActor);
        assertThat(second.invoiceCustomerId()).as("no default").isNull();
        assertThat(second.invoiceNameChoices()).extracting(c -> c.customerId() + ":" + c.source())
            .containsExactly(dealCustomerId(ticketId) + ":DEAL", other + ":PREVIOUS_ROUND");
    }

    @Test
    void invoiceName_changingTheQuotationDropsOnlyAPickThatCameFromIt() {
        long ticketId = confirmedDeal();
        jdbc.update("""
            INSERT INTO sales.quotation (ticket_id, number, issued_by, origin, doc_status, quotation_version)
            VALUES (:t, 'QT-SECOND-0014', :u, 'DEAL_DIRECT', 'APPROVED', 1)
            """, Map.of("t", ticketId, "u", salesActor.id()));
        var two = rounds.list(ticketId, salesActor).approvedQuotations();
        long a = two.get(0).id();
        long b = two.get(1).id();
        long customer = customerNamed("บริษัท จากใบเสนอ จำกัด", "0100000000444");
        long rid = rounds.createDraft(ticketId, a, salesActor).id();
        java.util.function.LongFunction<UpdateRequest> to = q -> new UpdateRequest(q, null, null);
        for (String source : List.of("QUOTATION", "DEPOSIT_NOTICE")) {
            rounds.update(rid, new UpdateRequest(a, null, null), salesActor);
            rounds.update(rid, invoicePick(customer, source), salesActor);
            assertThat(rounds.update(rid, to.apply(a), salesActor).invoiceCustomerId()).as("same quotation").isEqualTo(customer);
            assertThat(rounds.update(rid, to.apply(b), salesActor).invoiceCustomerId()).as(source).isNull();
        }
        for (String source : List.of("DEAL", "PREVIOUS_ROUND", "LIST")) {
            rounds.update(rid, new UpdateRequest(a, null, null), salesActor);
            rounds.update(rid, invoicePick(customer, source), salesActor);
            assertThat(rounds.update(rid, to.apply(b), salesActor).invoiceCustomerId()).as(source).isEqualTo(customer);
        }
        // send filling an empty quotation is not a change
        long ticket2 = confirmedDeal();
        long rid2 = rounds.createDraft(ticket2, null, salesActor).id();
        jdbc.update("UPDATE sales.delivery_request SET quotation_id = NULL WHERE delivery_request_id = :id", Map.of("id", rid2));
        rounds.update(rid2, invoicePick(customer, "QUOTATION"), salesActor);
        assertThat(rounds.send(rid2, null, salesActor).invoiceCustomerId()).isEqualTo(customer);
    }

    /** AC-13, the wrong way round: who must NOT write the pick, and what the readers must NOT receive. */
    @Test
    void invoiceName_onlyARoundWriterSetsIt_andNoReaderGetsWhatItMustNot() {
        long ticketId = confirmedDeal();
        long deal = dealCustomerId(ticketId);
        long other = customerNamed("บริษัท ของคนอื่น จำกัด", "0100000000555");
        EmployeeRepository employees = new EmployeeRepository(jdbc, new EmployeeReferenceRepository(jdbc),
            new EmployeeCodeGenerator(jdbc));
        UserPrincipal importer = actor(createEmployee(employees, "ฝ่ายนำเข้า ห้ามเลือก", "imp-0014@glr.co.th", "PCIM", "ฝ่ายนำเข้า", null), "import");
        UserPrincipal account = actor(createEmployee(employees, "บัญชี ห้ามเลือก", "acc-0014@glr.co.th", "AC", "บัญชี", null), "account");
        UserPrincipal issuer = issuer("issuer-0014@glr.co.th");
        long rid = rounds.createDraft(ticketId, null, salesActor).id();
        rounds.update(rid, invoicePick(deal, "DEAL"), salesActor);

        for (UserPrincipal outsider : List.of(otherSales, importer, account, warehouse, issuer, salesManagerActor)) {
            refusal(() -> rounds.update(rid, invoicePick(other, "LIST"), outsider), HttpStatus.FORBIDDEN);
            refusal(() -> rounds.update(rid, new UpdateRequest(null, null, null, null, null, null, null, null, null, true), outsider),
                HttpStatus.FORBIDDEN);
            // #119: where to deliver and who to call are the round writer's too
            refusal(() -> rounds.update(rid, delivery("TYPED", "ที่ส่งของคนนอก", null, List.of(ARUN)), outsider),
                HttpStatus.FORBIDDEN);
        }
        assertThat(pickRow(rid).get("invoice_customer_id")).isEqualTo(deal);
        assertThat(pickRow(rid).get("delivery_address")).isNull();
        assertThat(pickRow(rid).get("delivery_contacts")).isNull();
        rounds.update(rid, delivery("TYPED", "88 ซ.บางนา–ตราด 25 เขตบางนา", "https://maps.google.com/?q=1", List.of(ARUN)), salesActor);
        // a draft reaches neither account nor the issuer
        assertThat(rounds.list(ticketId, account).rounds()).isEmpty();
        refusal(() -> rounds.list(ticketId, issuer), HttpStatus.FORBIDDEN);

        rounds.update(rid, invoicePick(other, "LIST"), salesActor);
        rounds.send(rid, null, salesActor);
        assertThat(rounds.list(ticketId, warehouse).rounds()).singleElement().satisfies(r -> {
            assertThat(r.customerName()).isEqualTo("บริษัท ของคนอื่น จำกัด");
            assertThat(r.taxId()).isNull();
            assertThat(r.branch()).isNull();
            // #119 (owner, 2026-12-08): the warehouse now reads the tax invoice address, where to deliver and whom to call
            assertThat(r.customerAddress()).isEqualTo("1 ถนนทดสอบ");
            assertThat(r.deliveryAddress()).isEqualTo("88 ซ.บางนา–ตราด 25 เขตบางนา");
            assertThat(r.deliveryMapUrl()).isEqualTo("https://maps.google.com/?q=1");
            assertThat(r.deliveryContacts()).containsExactly(ARUN);
            assertThat(r.invoiceCustomerId()).isNull();
            assertThat(r.invoiceNameChoices()).isEmpty();
            assertThat(r.deliveryContactChoices()).isEmpty();
        });
        // a returned round is editable by sales only: the readers still get no choices
        rounds.sendBack(rid, new DeliveryRequestDtos.ReturnRequest(List.of("PAYMENT_PROOF"), null), warehouse);
        assertThat(rounds.list(ticketId, warehouse).rounds().get(0).invoiceNameChoices()).isEmpty();
        assertThat(rounds.list(ticketId, warehouse).rounds().get(0).deliveryContactChoices()).isEmpty();
        assertThat(rounds.list(ticketId, warehouse).rounds().get(0).taxId()).isNull();
        assertThat(rounds.list(ticketId, warehouse).rounds().get(0).customerAddress()).isEqualTo("1 ถนนทดสอบ");
        assertThat(rounds.list(ticketId, account).rounds()).allSatisfy(r -> assertThat(r.invoiceNameChoices()).isEmpty());
        assertThat(rounds.list(ticketId, salesManagerActor).rounds()).allSatisfy(r -> assertThat(r.invoiceNameChoices()).isEmpty());
        assertThat(rounds.list(ticketId, salesActor).rounds().get(0).invoiceNameChoices()).isNotEmpty();
    }

    private List<String> eventKinds(long ticketId) {
        return jdbc.query("SELECT kind FROM sales.ticket_event WHERE ticket_id = :id ORDER BY event_id",
            Map.of("id", ticketId), (rs, n) -> rs.getString("kind"));
    }

    /** AC-6: the pick, not the quotation's customer, is who every list and bell names. */
    @Test
    void invoiceName_thePickedCustomerIsTheBuyerEverywhereTheRoundIsNamed() throws Exception {
        long ticketId = confirmedDeal();
        var quotation = rounds.list(ticketId, salesActor).approvedQuotations().get(0);
        addressQuotation(ticketId, quotation.id(), customerNamed("บริษัท ผู้ซื้อในใบเสนอ จำกัด", "0100000000111"));
        String name = "บริษัท ชื่อที่ฝ่ายขายเลือก จำกัด";
        long chosen = customerNamed(name, "0100000000333");
        UserPrincipal issuer = issuer("issuer-0014-buyer@glr.co.th");
        long rid = rounds.createDraft(ticketId, null, salesActor).id();
        rounds.update(rid, invoicePick(chosen, "LIST"), salesActor);

        rounds.send(rid, null, salesActor);
        assertThat(messages("DELIVERY_REQUEST_SENT")).isNotEmpty().allSatisfy(m -> assertThat(m).contains(name));
        rounds.forward(rid, warehouse);
        assertThat(messages("DELIVERY_REQUEST_FORWARDED")).isNotEmpty().allSatisfy(m -> assertThat(m).contains(name));
        assertThat(rounds.buyerNameOfRound(rid)).as("the warehouse trip lists read this").isEqualTo(name);
        assertThat(rounds.invoiceQueue(null, null, issuer)).singleElement().satisfies(q -> assertThat(q.buyerName()).isEqualTo(name));
        assertThat(rounds.list(ticketId, issuer).rounds()).singleElement().satisfies(r -> {
            assertThat(r.customerName()).isEqualTo(name);
            assertThat(r.taxId()).isEqualTo("0100000000333");
            assertThat(r.branch()).isEqualTo("สำนักงานใหญ่");
            assertThat(r.customerAddress()).isEqualTo("1 ถนนทดสอบ");
            assertThat(r.customerFromDeal()).isFalse();
        });
        invoice(rid, "IV0014-0001", "100.00", issuer);
        assertThat(rounds.issuedInvoices(null, null, null, issuer).items()).singleElement().satisfies(i -> assertThat(i.buyerName()).isEqualTo(name));
    }

    // ── feedback #119: where to deliver and whom to call, per round ──────────────────────────

    private static final DeliveryRequestDtos.DeliveryContact ARUN =
        new DeliveryRequestDtos.DeliveryContact("คุณอรุณ ตัวอย่าง", "โฟร์แมน", "089-765-4321", null);

    private static UpdateRequest delivery(String source, String address, String mapUrl,
                                          List<DeliveryRequestDtos.DeliveryContact> contacts) {
        return new UpdateRequest(null, null, null, null, null, null, null, null, null, null, source, address, mapUrl, contacts);
    }

    private long contactOf(long customerId, String firstName, String position, String phone) {
        return new th.co.glr.hr.customer.ContactRepository(jdbc).create(customerId, firstName, "ตัวอย่าง", position, null, phone).id();
    }

    @Test
    void deliveryInfo_salesSetsItWhileTheRoundIsEditable_isRefusedOnceSent_andTheTripListsCarryIt() throws Exception {
        long ticketId = confirmedDeal();
        long foreman = contactOf(dealCustomerId(ticketId), "วิชัย", "โฟร์แมนหน้างาน", "081-234-5678");
        RoundDto draft = rounds.createDraft(ticketId, null, salesActor);
        long rid = draft.id();
        assertThat(draft.deliveryContactChoices()).extracting(DeliveryRequestDtos.DeliveryContact::contactId).contains(foreman);

        // A picked contact is stored as the customer record says, whatever name the client sent; a typed one as typed.
        RoundDto saved = rounds.update(rid, delivery("TYPED", "  39 ถ.บางนา–ตราด กม.8 บางพลี  ", "https://maps.app.goo.gl/abc",
            List.of(new DeliveryRequestDtos.DeliveryContact("ชื่อที่ส่งมา", null, null, foreman), ARUN)), salesActor);
        assertThat(saved.deliveryAddressSource()).isEqualTo("TYPED");
        assertThat(saved.deliveryAddress()).isEqualTo("39 ถ.บางนา–ตราด กม.8 บางพลี");
        assertThat(saved.deliveryMapUrl()).isEqualTo("https://maps.app.goo.gl/abc");
        assertThat(saved.deliveryContacts()).containsExactly(
            new DeliveryRequestDtos.DeliveryContact("วิชัย ตัวอย่าง", "โฟร์แมนหน้างาน", "081-234-5678", foreman), ARUN);
        assertThat(rounds.update(rid, new UpdateRequest(null, "หมายเหตุ", null), salesActor).deliveryContacts())
            .as("a save without them keeps them").hasSize(2);
        assertThat(rounds.list(ticketId, salesActor).rounds().get(0).deliveryAddress()).isEqualTo("39 ถ.บางนา–ตราด กม.8 บางพลี");

        // A picked contact that has since left the job's list (moved to another customer) is kept as stored when the
        // round's list is sent back, so the rep is never stuck; it is no longer offered.
        jdbc.update("UPDATE customers.contact SET customer_id = :c WHERE contact_id = :id",
            Map.of("c", customerNamed("บริษัท ย้ายไป จำกัด", "0100000000777"), "id", foreman));
        RoundDto kept = rounds.update(rid, delivery(null, null, null,
            List.of(new DeliveryRequestDtos.DeliveryContact(null, null, null, foreman), ARUN)), salesActor);
        assertThat(kept.deliveryContacts()).containsExactly(
            new DeliveryRequestDtos.DeliveryContact("วิชัย ตัวอย่าง", "โฟร์แมนหน้างาน", "081-234-5678", foreman), ARUN);
        assertThat(kept.deliveryContactChoices()).extracting(DeliveryRequestDtos.DeliveryContact::contactId).doesNotContain(foreman);

        // Bad input is refused and writes nothing.
        long stranger = contactOf(customerNamed("บริษัท ไม่เกี่ยว จำกัด", "0100000000666"), "สมใจ", null, "089-000-0000");
        for (UpdateRequest bad : List.of(
                delivery("SITE", "ที่ไหนสักแห่ง", null, null),
                delivery("TYPED", "ก".repeat(1001), null, null),
                delivery(null, null, "javascript:alert(1)", null),
                delivery(null, null, null, List.of(new DeliveryRequestDtos.DeliveryContact(" ", null, "081", null))),
                delivery(null, null, null, List.of(new DeliveryRequestDtos.DeliveryContact("ยาว", null, "1".repeat(41), null))),
                delivery(null, null, null, List.of(new DeliveryRequestDtos.DeliveryContact(null, null, null, stranger))))) {
            refusal(() -> rounds.update(rid, bad, salesActor), HttpStatus.BAD_REQUEST);
        }
        assertThat(pickRow(rid).get("delivery_address")).isEqualTo("39 ถ.บางนา–ตราด กม.8 บางพลี");

        // Blank clears.
        RoundDto cleared = rounds.update(rid, delivery(null, " ", "", List.of()), salesActor);
        assertThat(cleared.deliveryAddress()).isNull();
        assertThat(cleared.deliveryAddressSource()).isNull();
        assertThat(cleared.deliveryMapUrl()).isNull();
        assertThat(cleared.deliveryContacts()).isEmpty();
        rounds.update(rid, delivery("INVOICE_ADDRESS", "1 ถนนทดสอบ", null, List.of(ARUN)), salesActor);

        // Editable only while DRAFT or RETURNED, like the tax invoice pick: SENT, FORWARDED and INVOICED answer 409.
        UpdateRequest again = delivery("PREVIOUS_ROUND", "ที่อยู่ใหม่ของรอบนี้", null, null);
        EmployeeRepository employees = new EmployeeRepository(jdbc, new EmployeeReferenceRepository(jdbc),
            new EmployeeCodeGenerator(jdbc));
        UserPrincipal manager = actor(createEmployee(employees, "หัวหน้าคลัง 119", "wh-mgr-119@glr.co.th", "WH", "คลังสินค้า", "ผู้จัดการ"), "warehouse");
        rounds.send(picked(rid), null, salesActor);
        assertThat(messages("DELIVERY_REQUEST_SENT")).singleElement().asString()
            .contains("สถานที่ส่ง: 1 ถนนทดสอบ").contains("ผู้ติดต่อ: คุณอรุณ ตัวอย่าง 089-765-4321");
        refusal(() -> rounds.update(rid, again, salesActor), HttpStatus.CONFLICT);
        rounds.sendBack(rid, new DeliveryRequestDtos.ReturnRequest(List.of("DELIVERY_DATE_PLACE"), null), warehouse);
        assertThat(rounds.update(rid, again, salesActor).deliveryAddress()).isEqualTo("ที่อยู่ใหม่ของรอบนี้");
        rounds.send(rid, null, salesActor);
        UserPrincipal issuer = issuer("issuer-119@glr.co.th");
        rounds.forward(rid, warehouse);
        refusal(() -> rounds.update(rid, again, salesActor), HttpStatus.CONFLICT);
        invoice(rid, "IV0119-0001", "100.00", issuer);
        refusal(() -> rounds.update(rid, delivery("TYPED", "แก้หลังออกใบกำกับ", null, null), salesActor), HttpStatus.CONFLICT);
        assertThat(pickRow(rid).get("delivery_address")).isEqualTo("ที่อยู่ใหม่ของรอบนี้");

        // The warehouse lists and the trip page read the same address and contacts.
        var trips = transactional(new th.co.glr.hr.deliverytrip.DeliveryTripService(new th.co.glr.hr.deliverytrip.DeliveryTripRepository(jdbc),
            rounds, new th.co.glr.hr.auth.EmployeeAuthRepository(jdbc), new NotificationRepository(jdbc, SalesNotificationMailer.NO_OP), transactionManager));
        assertThat(trips.home(manager).waiting()).filteredOn(r -> r.roundId() == rid).singleElement().satisfies(r -> {
            assertThat(r.deliveryAddress()).isEqualTo("ที่อยู่ใหม่ของรอบนี้");
            assertThat(r.deliveryContacts()).containsExactly(ARUN);
        });
        var trip = trips.create(new th.co.glr.hr.deliverytrip.DeliveryTripDtos.TripRequest(TODAY.plusDays(1), "สายบางนา", null, null,
            null, List.of(rid), null, null), manager);
        assertThat(trip.rounds()).singleElement().satisfies(r -> {
            assertThat(r.deliveryAddress()).isEqualTo("ที่อยู่ใหม่ของรอบนี้");
            assertThat(r.deliveryContacts()).containsExactly(ARUN);
        });
    }

    private List<String> messages(String type) {
        return jdbc.queryForList("SELECT message FROM hr.notification WHERE type = :t", Map.of("t", type), String.class);
    }

    /** AC-7: confirming freezes the buyer; a void drops the copy and keeps the pick. */
    @Test
    void invoiceName_confirmFreezesTheBuyer_andAVoidClearsTheCopyButKeepsThePick() throws Exception {
        long ticketId = confirmedDeal();
        long chosen = customerNamed("บริษัท ชื่อตอนออกใบกำกับ จำกัด", "0100000000444");
        UserPrincipal issuer = issuer("issuer-0014-freeze@glr.co.th");
        long rid = rounds.createDraft(ticketId, null, salesActor).id();
        rounds.update(rid, invoicePick(chosen, "LIST"), salesActor);
        rounds.send(rid, null, salesActor);
        rounds.forward(rid, warehouse);
        assertThat(frozen(rid).values()).containsOnlyNulls();
        invoice(rid, "IV0014-0002", "100.00", issuer);
        assertThat(frozen(rid)).containsEntry("invoice_customer_name", "บริษัท ชื่อตอนออกใบกำกับ จำกัด")
            .containsEntry("invoice_customer_tax_id", "0100000000444")
            .containsEntry("invoice_customer_branch", "สำนักงานใหญ่")
            .containsEntry("invoice_customer_address", "1 ถนนทดสอบ");

        jdbc.update("UPDATE customers.customer SET name = 'ชื่อที่แก้ทีหลัง' WHERE customer_id = :c", Map.of("c", chosen));
        assertThat(rounds.issuedInvoices(null, null, null, issuer).items()).singleElement()
            .satisfies(i -> assertThat(i.buyerName()).isEqualTo("บริษัท ชื่อตอนออกใบกำกับ จำกัด"));
        assertThat(rounds.list(ticketId, issuer).rounds()).singleElement().satisfies(r -> {
            assertThat(r.customerName()).isEqualTo("บริษัท ชื่อตอนออกใบกำกับ จำกัด");
            assertThat(r.customerFromDeal()).isFalse();
        });

        rounds.voidInvoice(rid, new DeliveryRequestDtos.VoidInvoiceRequest("ชื่อผิด"), issuer);
        assertThat(frozen(rid).values()).containsOnlyNulls();
        assertThat(pickRow(rid)).containsEntry("invoice_customer_id", chosen);
        assertThat(rounds.buyerNameOfRound(rid)).isEqualTo("ชื่อที่แก้ทีหลัง");
    }

    /** AC-7: a round forwarded before the pick existed still gets a copy, of the buyer derived at confirm. */
    @Test
    void invoiceName_aRoundWithNoPickFreezesTheDerivedBuyer() throws Exception {
        long ticketId = confirmedDeal();
        var quotation = rounds.list(ticketId, salesActor).approvedQuotations().get(0);
        addressQuotation(ticketId, quotation.id(), customerNamed("บริษัท ผู้ซื้อในใบเสนอ จำกัด", "0100000000111"));
        UserPrincipal issuer = issuer("issuer-0014-nopick@glr.co.th");
        long rid = rounds.createDraft(ticketId, null, salesActor).id();
        rounds.send(picked(rid), null, salesActor);
        rounds.forward(rid, warehouse);
        jdbc.update("UPDATE sales.delivery_request SET invoice_customer_id = NULL, invoice_customer_source = NULL"
            + " WHERE delivery_request_id = :id", Map.of("id", rid));
        String jobCustomer = jdbc.queryForObject("SELECT customer_name FROM sales.ticket WHERE ticket_id = :t", Map.of("t", ticketId), String.class);
        assertThat(rounds.invoiceQueue(jobCustomer, null, issuer)).as("the job's own customer finds it too, as on the other two lists").hasSize(1);
        invoice(rid, "IV0014-0003", "100.00", issuer);
        assertThat(frozen(rid)).containsEntry("invoice_customer_name", "บริษัท ผู้ซื้อในใบเสนอ จำกัด")
            .containsEntry("invoice_customer_tax_id", "0100000000111")
            .containsEntry("invoice_customer_address", "1 ถนนทดสอบ");
        // Spec 0030: an invoice from before the frozen copy is found, and kept by its void, under the buyer its row shows.
        jdbc.update("UPDATE sales.delivery_request SET invoice_customer_name = NULL, invoice_customer_tax_id = NULL, invoice_customer_branch = NULL,"
            + " invoice_customer_address = NULL WHERE delivery_request_id = :id", Map.of("id", rid));
        assertThat(rounds.issuedInvoices("ผู้ซื้อในใบเสนอ", null, null, issuer).items()).singleElement()
            .satisfies(i -> assertThat(i.buyerName()).isEqualTo("บริษัท ผู้ซื้อในใบเสนอ จำกัด"));
        rounds.voidInvoice(rid, new DeliveryRequestDtos.VoidInvoiceRequest("ทดสอบ"), issuer);
        assertThat(rounds.cancelledInvoices("ผู้ซื้อในใบเสนอ", null, null, issuer).items()).singleElement().satisfies(v -> {
            assertThat(v.buyerName()).isEqualTo("บริษัท ผู้ซื้อในใบเสนอ จำกัด");
            assertThat(v.facts().taxId()).isEqualTo("0100000000111");
        });
    }

    /** AC-8, wrong way round first: only the issuer sends a FORWARDED round back, and only with a reason. */
    @Test
    void invoiceName_onlyTheIssuerSendsAForwardedRoundBackToSales() {
        long ticketId = confirmedDeal();
        UserPrincipal issuer = issuer("issuer-0014-back@glr.co.th");
        long rid = rounds.createDraft(ticketId, null, salesActor).id();
        rounds.send(picked(rid), null, salesActor);
        var why = new DeliveryRequestDtos.IssuerReturnRequest("ลูกค้าแจ้งเปลี่ยนชื่อ");
        refusal(() -> rounds.sendBackForwarded(rid, why, issuer), HttpStatus.CONFLICT); // still with the warehouse
        rounds.forward(rid, warehouse);
        Object pick = pickRow(rid).get("invoice_customer_id");

        refusal(() -> rounds.sendBackForwarded(rid, why, salesActor), HttpStatus.FORBIDDEN);
        // Request #141: the planner issues too, so the warehouse (the only warehouse person here) may send it back; an account user without the grant may not.
        refusal(() -> rounds.sendBackForwarded(rid, why, actor(otherSales.id(), "account")), HttpStatus.FORBIDDEN);
        refusal(() -> rounds.sendBackForwarded(rid, why, actor(issuer.id(), "import")), HttpStatus.FORBIDDEN);
        refusal(() -> rounds.sendBackForwarded(rid, new DeliveryRequestDtos.IssuerReturnRequest("  "), issuer), HttpStatus.BAD_REQUEST);
        refusal(() -> rounds.sendBackForwarded(rid, null, issuer), HttpStatus.BAD_REQUEST);
        assertThat(pickRow(rid)).containsEntry("status", "FORWARDED");

        rounds.sendBackForwarded(rid, why, issuer);
        assertThat(pickRow(rid)).containsEntry("status", "RETURNED").containsEntry("invoice_customer_id", pick);
        // the issuer's own bell type, so its title does not say the warehouse sent it back
        assertThat(notices(salesActor.id(), "DELIVERY_REQUEST_RETURNED")).isEmpty();
        assertThat(notices(salesActor.id(), "DELIVERY_REQUEST_RETURNED_BY_ISSUER")).singleElement()
            .satisfies(m -> assertThat(m).contains("ฝ่ายบัญชีส่งกลับ: ลูกค้าแจ้งเปลี่ยนชื่อ"));
        assertThat(jdbc.queryForList("SELECT title FROM hr.notification WHERE employee_id = :e AND type = :t",
            Map.of("e", salesActor.id(), "t", "DELIVERY_REQUEST_RETURNED_BY_ISSUER"), String.class))
            .containsExactly("ฝ่ายบัญชีส่งกลับ แก้ไขแล้วส่งอีกครั้ง");
        assertThat(rounds.list(ticketId, salesActor).rounds()).singleElement().satisfies(r -> {
            assertThat(r.returnReasonText()).isEqualTo("ลูกค้าแจ้งเปลี่ยนชื่อ");
            assertThat(r.viewer().canEdit()).isTrue();
        });
        refusal(() -> rounds.sendBackForwarded(rid, why, issuer), HttpStatus.CONFLICT);
        rounds.send(rid, null, salesActor); // sales repicks if needed and sends again
        assertThat(pickRow(rid)).containsEntry("status", "SENT");
    }

    private static MockMultipartFile invoicePdf(byte[] bytes) {
        return new MockMultipartFile("file", "iv.pdf", "application/pdf", bytes);
    }

    /** A tax invoice's buyer block with a Thai text layer; every value is made up. */
    private static MockMultipartFile buyerPdf(String name, String taxId) throws Exception {
        return invoicePdf(th.co.glr.hr.deliveryrequest.TaxInvoiceBuyerReaderTest.pdf(
            "ลูกค้า AB-0001", name, "1 ถนนทดสอบ", "เลขประจำตัวผู้เสียภาษี " + taxId));
    }

    @Test
    void invoiceName_aPdfNamingAnotherBuyerOnlyWarns_onAttachAndOnReplace() throws Exception {
        long ticketId = confirmedDeal();
        UserPrincipal issuer = issuer("issuer-0014-pdf@glr.co.th");
        String name = "บริษัท ผู้ซื้อของรอบ จำกัด";
        long buyer = customerNamed(name, "0100000000444");
        long rid = rounds.createDraft(ticketId, null, salesActor).id();
        rounds.update(rid, invoicePick(buyer, "LIST"), salesActor);
        rounds.send(rid, null, salesActor);
        rounds.forward(rid, warehouse);
        var other = new DeliveryRequestDtos.BuyerMismatch("บริษัท รายอื่น จำกัด", "0100000000555", name, "0100000000444");

        assertThat(rounds.attachTaxInvoice(rid, buyerPdf(name, "0100000000444"), issuer).buyerMismatch()).isNull();
        // a scan (no text layer) and a broken file are attached all the same, with nothing to say
        assertThat(rounds.attachTaxInvoice(rid, invoicePdf(th.co.glr.hr.deliveryrequest.TaxInvoiceBuyerReaderTest.pdf()), issuer)
            .buyerMismatch()).isNull();
        assertThat(rounds.attachTaxInvoice(rid, invoicePdf("%PDF-broken".getBytes()), issuer).buyerMismatch()).isNull();
        assertThat(rounds.attachTaxInvoice(rid, buyerPdf("บริษัท รายอื่น จำกัด", "0100000000555"), issuer).buyerMismatch())
            .isEqualTo(other);

        // a warning, not a refusal
        assertThat(rounds.confirmInvoice(rid, new DeliveryRequestDtos.ConfirmInvoiceRequest("IV2611-0900", TODAY,
            new BigDecimal("100.00")), issuer).status()).isEqualTo("INVOICED");

        // a replaced file is checked against the copy frozen on the invoice, not the customer record as it is now
        jdbc.update("UPDATE customers.customer SET name = 'บริษัท เปลี่ยนชื่อแล้ว จำกัด', tax_id = '0100000000666'"
            + " WHERE customer_id = :c", Map.of("c", buyer));
        String fileSql = "SELECT invoice_attachment_id FROM sales.delivery_request WHERE delivery_request_id = :r";
        var wrong = rounds.replaceInvoiceFile(rid, buyerPdf("บริษัท รายอื่น จำกัด", "0100000000555"),
            jdbc.queryForObject(fileSql, Map.of("r", rid), Long.class), "ไฟล์ผิดคน", issuer);
        assertThat(wrong.buyerMismatch()).isEqualTo(other);
        assertThat(wrong.round().status()).isEqualTo("INVOICED");
        assertThat(rounds.replaceInvoiceFile(rid, buyerPdf(name, "0100000000444"),
            jdbc.queryForObject(fileSql, Map.of("r", rid), Long.class), "ไฟล์ผิดคน", issuer).buyerMismatch()).isNull();
    }

    @Test
    void anInvoiceWithoutAFileGetsOne_onlyTheFileChanges_andAnotherInvoicesFileIsRefused() throws Exception {
        long ticketId = confirmedDeal();
        UserPrincipal issuer = issuer("issuer-attach-dr@glr.co.th");
        long rid = rounds.createDraft(ticketId, null, salesActor).id();
        rounds.send(picked(rid), null, salesActor);
        rounds.forward(rid, warehouse);
        legacyInvoice(rid, "IV6900042", "100.00", issuer);
        var right = invoicePdf(TaxInvoicePdfReaderTest.pdf("PO No. PO6911001", "No. IV6900042", "Grand Total 999.00"));
        var other = invoicePdf(TaxInvoicePdfReaderTest.pdf("No. IV6900043", "Grand Total 100.00"));
        var scan = invoicePdf(TaxInvoicePdfReaderTest.pdf("nothing to read"));
        // an invoice that has a file goes through the replace, which asks for a reason
        refusal(() -> rounds.checkInvoiceFile(rid, right, issuer), HttpStatus.CONFLICT);

        Runnable noFile = () -> {
            jdbc.update("UPDATE sales.delivery_request SET invoice_attachment_id = NULL WHERE delivery_request_id = :r", Map.of("r", rid));
            jdbc.update("DELETE FROM sales.attachment WHERE delivery_request_id = :r AND attach_type = 'INVOICE'", Map.of("r", rid));
        };
        noFile.run(); // as the register import leaves it
        assertThat(rounds.issuedInvoices(null, null, null, issuer).items()).as("the list opens when no invoice has a file").singleElement()
            .satisfies(i -> assertThat(i.attachmentId()).isNull());
        refusal(() -> rounds.checkInvoiceFile(rid, right, salesActor), HttpStatus.FORBIDDEN);
        refusal(() -> rounds.checkInvoiceFile(rid, right, warehouse), HttpStatus.FORBIDDEN);
        var wrong = rounds.checkInvoiceFile(rid, other, issuer);
        assertThat(wrong.numberMismatch()).isTrue();
        assertThat(refusal(() -> rounds.attachInvoiceFile(rid, other, issuer, wrong), HttpStatus.CONFLICT).getMessage())
            .contains("IV6900043").contains("IV6900042");
        assertThat(rounds.checkInvoiceFile(rid, scan, issuer)).satisfies(c -> {
            assertThat(c.read().invoiceNumber()).isNull();
            assertThat(c.numberMismatch()).isFalse();
        });

        var paid = new TicketRepository(jdbc).sumPaid(ticketId);
        int told = notices(salesActor.id(), "TAX_INVOICE_CONFIRMED").size();
        var checked = rounds.checkInvoiceFile(rid, right, issuer);
        assertThat(checked.numberMismatch()).isFalse();
        assertThat(checked.totalMismatch()).as("a different total only warns").isTrue();
        RoundDto done = rounds.attachInvoiceFile(rid, right, issuer, checked);
        assertThat(done.status()).isEqualTo("INVOICED");
        assertThat(done.invoice().number()).isEqualTo("IV6900042");
        assertThat(done.invoice().total()).isEqualByComparingTo("100.00");
        assertThat(done.files()).filteredOn(f -> "INVOICE".equals(f.kind())).hasSize(1);
        assertThat(new TicketRepository(jdbc).sumPaid(ticketId)).isEqualByComparingTo(paid);
        assertThat(notices(salesActor.id(), "TAX_INVOICE_CONFIRMED")).as("no notice").hasSize(told);
        assertThat(eventKinds(ticketId)).contains("TAX_INVOICE_FILE_REPLACED");
        refusal(() -> rounds.attachInvoiceFile(rid, right, issuer, checked), HttpStatus.CONFLICT); // a second screen
        // Account in scope, without the issuer grant, may attach too.
        noFile.run();
        EmployeeRepository employees = new EmployeeRepository(jdbc, new EmployeeReferenceRepository(jdbc),
            new EmployeeCodeGenerator(jdbc));
        var account = actor(createEmployee(employees, "บัญชี แนบไฟล์", "acc-attach-dr@glr.co.th", "AC", "บัญชี", null), "account");
        assertThat(rounds.attachInvoiceFile(rid, scan, account, rounds.checkInvoiceFile(rid, scan, account)).files()).isNotEmpty();
    }

    @Test
    void invoiceName_aRoundWithNoPickIsCheckedAgainstTheBuyerItShows() throws Exception {
        long ticketId = confirmedDeal();
        UserPrincipal issuer = issuer("issuer-0014-nopick@glr.co.th");
        long rid = rounds.createDraft(ticketId, null, salesActor).id();
        rounds.send(picked(rid), null, salesActor);
        rounds.forward(rid, warehouse);
        // forwarded before spec 0014: no pick, so the round still shows the derived buyer
        jdbc.update("UPDATE sales.delivery_request SET invoice_customer_id = NULL, invoice_customer_source = NULL"
            + " WHERE delivery_request_id = :id", Map.of("id", rid));
        RoundDto shown = rounds.list(ticketId, issuer).rounds().get(0);

        assertThat(rounds.attachTaxInvoice(rid, buyerPdf(shown.customerName(), String.valueOf(shown.taxId())), issuer)
            .buyerMismatch()).isNull();
        assertThat(rounds.attachTaxInvoice(rid, buyerPdf("บริษัท รายอื่น จำกัด", ""), issuer).buyerMismatch())
            .isEqualTo(new DeliveryRequestDtos.BuyerMismatch("บริษัท รายอื่น จำกัด", null, shown.customerName(), shown.taxId()));
    }

    /** AC-3 on the server, wrong way round first: a round writer who may not create quotations (the CEO) picks only one
     * of the round's own choices, with that choice's source; a customer from the list is refused and nothing changes. */
    @Test
    void invoiceName_aWriterWhoMayNotCreateQuotationsPicksOnlyFromTheChoices() {
        long ticketId = confirmedDeal();
        long deal = dealCustomerId(ticketId);
        long stranger = customerNamed("บริษัท นอกรายการ จำกัด", "0100000000777");
        EmployeeRepository employees = new EmployeeRepository(jdbc, new EmployeeReferenceRepository(jdbc),
            new EmployeeCodeGenerator(jdbc));
        UserPrincipal ceo = actor(createEmployee(employees, "ผู้บริหาร เลือกชื่อ", "ceo-0014@glr.co.th", "MD", "ผู้บริหาร", null), "ceo");
        long rid = rounds.createDraft(ticketId, null, salesActor).id();

        refusal(() -> rounds.update(rid, invoicePick(stranger, "LIST"), ceo), HttpStatus.FORBIDDEN);
        refusal(() -> rounds.update(rid, invoicePick(stranger, "DEAL"), ceo), HttpStatus.FORBIDDEN);
        refusal(() -> rounds.update(rid, invoicePick(deal, "LIST"), ceo), HttpStatus.FORBIDDEN);
        assertThat(pickRow(rid).get("invoice_customer_id")).isNull();

        assertThat(rounds.update(rid, invoicePick(deal, "DEAL"), ceo).invoiceCustomerId()).isEqualTo(deal);
        // a quotation creator still picks anyone from the list
        assertThat(rounds.update(rid, invoicePick(stranger, "LIST"), salesActor).invoiceCustomerId()).isEqualTo(stranger);
    }

    /** AC-8 then AC-9: after a void and a send back, the PDF attached before the send back cannot be confirmed under the
     * new pick; the issuer must attach the corrected invoice, which is checked again. */
    @Test
    void invoiceName_afterASendBackTheOldPdfMustBeReplacedBeforeConfirm() throws Exception {
        long ticketId = confirmedDeal();
        UserPrincipal issuer = issuer("issuer-0014-resend@glr.co.th");
        long wrong = customerNamed("บริษัท ชื่อเดิมที่ผิด จำกัด", "0100000000888");
        long right = customerNamed("บริษัท ชื่อที่ถูก จำกัด", "0100000000999");
        long rid = rounds.createDraft(ticketId, null, salesActor).id();
        rounds.update(rid, invoicePick(wrong, "LIST"), salesActor);
        rounds.send(rid, null, salesActor);
        rounds.forward(rid, warehouse);
        invoice(rid, "IV0014-0010", "100.00", issuer);
        rounds.voidInvoice(rid, new DeliveryRequestDtos.VoidInvoiceRequest("ชื่อผิด"), issuer);
        rounds.sendBackForwarded(rid, new DeliveryRequestDtos.IssuerReturnRequest("ลูกค้าแจ้งชื่อใหม่"), issuer);
        rounds.update(rid, invoicePick(right, "LIST"), salesActor);
        rounds.send(rid, null, salesActor);
        rounds.forward(rid, warehouse);

        var confirm = new DeliveryRequestDtos.ConfirmInvoiceRequest("IV0014-0011", TODAY, new BigDecimal("100.00"));
        assertThat(refusal(() -> rounds.confirmInvoice(rid, confirm, issuer), HttpStatus.CONFLICT).getMessage())
            .isEqualTo("แนบไฟล์ใบกำกับภาษีก่อนยืนยัน");
        assertThat(frozen(rid).values()).containsOnlyNulls();

        assertThat(rounds.attachTaxInvoice(rid, buyerPdf("บริษัท ชื่อที่ถูก จำกัด", "0100000000999"), issuer).buyerMismatch()).isNull();
        assertThat(rounds.confirmInvoice(rid, confirm, issuer).status()).isEqualTo("INVOICED");
        assertThat(frozen(rid)).containsEntry("invoice_customer_name", "บริษัท ชื่อที่ถูก จำกัด");
    }

    /** AC-2 for a round confirmed with no pick (owner ruling on PR #1473): confirm records the buyer it froze as the
     * round's pick, so a later round is still offered it as the previous round's name. */
    @Test
    void invoiceName_aRoundConfirmedWithNoPickIsStillOfferedAsThePreviousRound() throws Exception {
        long ticketId = confirmedDeal();
        var quotation = rounds.list(ticketId, salesActor).approvedQuotations().get(0);
        long party = customerNamed("บริษัท ผู้ซื้อรอบเก่า จำกัด", "0100000000121");
        addressQuotation(ticketId, quotation.id(), party);
        UserPrincipal issuer = issuer("issuer-0014-legacy@glr.co.th");
        long first = rounds.createDraft(ticketId, null, salesActor).id();
        rounds.send(picked(first), null, salesActor);
        jdbc.update("UPDATE sales.delivery_request_line SET qty = qty / 2 WHERE delivery_request_id = :id", Map.of("id", first));
        rounds.forward(first, warehouse);
        // sent before spec 0014: no pick
        jdbc.update("UPDATE sales.delivery_request SET invoice_customer_id = NULL, invoice_customer_source = NULL"
            + " WHERE delivery_request_id = :id", Map.of("id", first));
        invoice(first, "IV0014-0020", "100.00", issuer);
        assertThat(pickRow(first)).containsEntry("invoice_customer_id", party).containsEntry("invoice_customer_source", "QUOTATION");

        // the quotation no longer names that buyer: only the previous round can offer it
        jdbc.update("UPDATE sales.quotation SET party_id = NULL WHERE quotation_id = :q", Map.of("q", quotation.id()));
        RoundDto second = rounds.createDraft(ticketId, null, salesActor);
        assertThat(second.invoiceCustomerId()).as("still no default").isNull();
        assertThat(second.invoiceNameChoices()).extracting(c -> c.customerId() + ":" + c.source())
            .contains(party + ":PREVIOUS_ROUND");
    }

    /** The pick confirm records is the customer it froze: a chosen เรียน wins over the quotation's party, as in
     * quotationBuyer (PR #1473 review). */
    @Test
    void invoiceName_aRoundConfirmedWithNoPickRecordsTheChosenAddresseeItFroze() throws Exception {
        long ticketId = confirmedDeal();
        var quotation = rounds.list(ticketId, salesActor).approvedQuotations().get(0);
        long party = customerNamed("บริษัท คู่สัญญาใบเสนอราคา จำกัด", "0100000000131");
        addressQuotation(ticketId, quotation.id(), party);
        long addressee = customerNamed("บริษัท ผู้รับเอกสารที่เลือก จำกัด", "0100000000132");
        noticeAddressedTo(ticketId, quotation.number(), addressee, "DN-0014-C");
        UserPrincipal issuer = issuer("issuer-0014-chosen@glr.co.th");
        long rid = rounds.createDraft(ticketId, null, salesActor).id();
        rounds.send(picked(rid), null, salesActor);
        rounds.forward(rid, warehouse);
        jdbc.update("UPDATE sales.delivery_request SET invoice_customer_id = NULL, invoice_customer_source = NULL"
            + " WHERE delivery_request_id = :id", Map.of("id", rid));
        invoice(rid, "IV0014-0030", "100.00", issuer);

        assertThat(jdbc.queryForObject("SELECT invoice_customer_name FROM sales.delivery_request WHERE delivery_request_id = :id",
            Map.of("id", rid), String.class)).isEqualTo("บริษัท ผู้รับเอกสารที่เลือก จำกัด");
        assertThat(pickRow(rid)).containsEntry("invoice_customer_id", addressee).containsEntry("invoice_customer_source", "DEPOSIT_NOTICE");
    }

    /** Like the warehouse's send back: a forwarded round with goods already recorded on it cannot go back to sales,
     * or sales could rewrite lines below what was delivered (PR #1473 review). */
    @Test
    void invoiceName_theIssuerCannotSendBackARoundWithGoodsDelivered() {
        long ticketId = confirmedDeal();
        jdbc.update("UPDATE sales.ticket SET fulfillment_status = 'GOODS_RECEIVED' WHERE ticket_id = :t", Map.of("t", ticketId));
        new TicketRepository(jdbc).addEvent(ticketId, salesActor.id(), "เจ้าของ", "GOODS_RECEIVED", null, null, null);
        UserPrincipal issuer = issuer("issuer-0014-delivered@glr.co.th");
        long rid = rounds.createDraft(ticketId, null, salesActor).id();
        rounds.send(picked(rid), null, salesActor);
        rounds.forward(rid, warehouse);
        rounds.recordDelivery(rid, new th.co.glr.hr.ticket.RoundDeliveryRequest(null, true, null, "คุณลูกค้า", null,
            "ส่งก่อนออกใบกำกับ"), warehouse);

        refusal(() -> rounds.sendBackForwarded(rid, new DeliveryRequestDtos.IssuerReturnRequest("ชื่อผิด"), issuer),
            HttpStatus.CONFLICT);
        assertThat(pickRow(rid)).containsEntry("status", "FORWARDED");
    }

    private Map<String, Object> frozen(long rid) {
        return jdbc.queryForMap("SELECT invoice_customer_name, invoice_customer_tax_id, invoice_customer_branch,"
            + " invoice_customer_address FROM sales.delivery_request WHERE delivery_request_id = :id", Map.of("id", rid));
    }
}
