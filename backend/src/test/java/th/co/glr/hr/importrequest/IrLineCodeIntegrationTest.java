package th.co.glr.hr.importrequest;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import org.assertj.core.api.ThrowableAssert.ThrowingCallable;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import th.co.glr.hr.auth.EmployeeAuthRepository;
import th.co.glr.hr.common.ApiException;
import th.co.glr.hr.factory.FactoryConfigRepository;
import th.co.glr.hr.importrequest.ImportRequestDtos.ImportRequestDto;
import th.co.glr.hr.importrequest.ImportRequestDtos.IrLineCodeDto;
import th.co.glr.hr.importrequest.ImportRequestRequests.DealLineCodeInput;
import th.co.glr.hr.importrequest.ImportRequestRequests.UpdateEmailDraftRequest;
import th.co.glr.hr.notification.NotificationRepository;
import th.co.glr.hr.support.RecordingSalesMailer;
import th.co.glr.hr.ticket.DealStage;
import th.co.glr.hr.ticket.TicketRepository;

/** V293: no new IR without product codes, the "ask import" exit, and import correcting a code on an IR that is out. */
class IrLineCodeIntegrationTest extends SplitFixtureSupport {
    private RecordingSalesMailer mailer;
    private IrLineCodeService codes;
    private TicketRepository tickets;
    private long ticket;
    private long coded;
    private long uncoded;

    @BeforeEach
    void deal() {
        tickets = new TicketRepository(jdbc);
        mailer = fixtureMailer;
        codes = new IrLineCodeService(stored, new IrLineCodeRepository(jdbc), service, tickets, new NotificationRepository(jdbc, mailer));
        jdbc.update("WITH d AS (INSERT INTO hr.division (source_code, name_th) VALUES ('PCIM', 'นำเข้า') ON CONFLICT DO NOTHING RETURNING division_id) "
            + "UPDATE hr.employee SET division_id = (SELECT division_id FROM d) WHERE employee_id = :e", Map.of("e", importUser.id()));
        insertFactory("Pin Alpha", "IT");
        ticket = insertTicket("CODE-1");
        coded = insertItem(ticket, "Pin Alpha", "PA-100", "60x60 cm", "5", "0", 0, null);
        uncoded = insertItem(ticket, "Pin Alpha", "Series Name", "60x120 cm", "7", "0", 1, null);
        long stock = insertItem(ticket, "Pin Alpha", "Stock Series", "30x30 cm", "3", "3", 2, null);
        jdbc.update("UPDATE sales.ticket_item SET catalog_product_code = NULL WHERE item_id IN (:ids)", Map.of("ids", List.of(uncoded, stock)));
    }

    @Test
    void aLineWithOnlyAModelNameBlocksTheIr_untilImportAnswersTheAsk() {
        assertRefused(() -> service.createDrafts(ticket, null, owner), HttpStatus.CONFLICT, ImportRequestService.MISSING_CODE_PREFIX + "Brand Series Name");
        assertThat(stored.findByTicket(ticket)).isEmpty();
        assertThat(service.coverage(ticket, owner).lineCodes()).filteredOn(IrLineCodeDto::missing) // the stock line is not listed
            .singleElement().satisfies(l -> assertThat(l.code()).isNull());

        assertRefused(() -> codes.ask(ticket, List.of(uncoded), importUser), HttpStatus.FORBIDDEN, "");
        assertRefused(() -> codes.ask(ticket, List.of(uncoded), otherSalesRep), HttpStatus.FORBIDDEN, "");
        assertThat(codes.ask(ticket, List.of(coded, uncoded), owner)).filteredOn(l -> l.askedAt() != null).extracting(IrLineCodeDto::ticketItemId)
            .containsExactly(uncoded);
        codes.ask(ticket, List.of(uncoded), owner); // a second tap
        assertThat(bells("IMPORT_CODE_REQUESTED", "/import/deals/" + ticket)).isEqualTo(1);

        for (var stranger : List.of(otherSalesRep, salesManager, accountUser)) {
            assertRefused(() -> codes.save(ticket, input(uncoded, "X"), stranger), HttpStatus.FORBIDDEN, "");
        }
        codes.save(ticket, input(uncoded, "  PA-200 \n R "), importUser);
        assertThat(bells("IMPORT_CODE_FILLED", "/tickets/" + ticket)).isEqualTo(1);

        ImportRequestDto ir = service.createDrafts(ticket, null, owner).get(0);
        assertThat(ir.items()).extracting(ImportRequestDtos.ImportRequestItemDto::code).containsExactly("PA-100", "PA-200 R");
    }

    @Test
    void importMayTypeACodeEarlyOnlyWhenSalesAsked() {
        jdbc.update("UPDATE sales.ticket SET sales_stage = :s, status = 'draft', payment_status = NULL WHERE ticket_id = :t",
            Map.of("s", DealStage.LEAD_APPROACH, "t", ticket));
        assertThat(tickets.isInImportScope(ticket)).isFalse();
        assertRefused(() -> codes.save(ticket, input(uncoded, "PA-200"), importUser), HttpStatus.FORBIDDEN, "");
        codes.ask(ticket, List.of(uncoded), owner);
        assertThat(codes.save(ticket, input(uncoded, "PA-200"), importUser)).noneMatch(IrLineCodeDto::missing);
    }

    @Test
    void beforeTheOrderIsConfirmed_theCodeIsKeptOnTheQuotationLine_andSurvivesAnItemEdit() {
        long early = insertTicket("CODE-2");
        long q = insertLiveDirectQuotation(early);
        long line = jdbc.queryForObject("""
            INSERT INTO sales.quotation_item (quotation_id, seq, unit_price, amount, brand, model, size, qty)
            VALUES (:q, 1, 1, 1, 'Brand', 'Early Series', '60x60 cm', 4) RETURNING quotation_item_id""", Map.of("q", q), Long.class);
        jdbc.update("""
            INSERT INTO sales.quotation_item (quotation_id, seq, unit_price, amount, brand, model, qty, stock_source)
            VALUES (:q, 2, 1, 1, 'Brand', 'From Stock', 4, 'IN_THAILAND')""", Map.of("q", q));
        assertThat(service.coverage(early, owner).lineCodes()).singleElement().satisfies(l -> {
            assertThat(l.ticketItemId()).isEqualTo(line);
            assertThat(l.missing()).isTrue();
        });
        codes.save(early, input(line, "EARLY-1"), owner);

        // the confirm copies the quotation line
        long item = insertItem(early, "Pin Alpha", "Early Series", "60x60 cm", "4", "0", 0, null);
        jdbc.update("UPDATE sales.ticket_item SET catalog_product_code = NULL, source_quotation_item_id = :q WHERE item_id = :i", Map.of("q", line, "i", item));
        assertThat(service.linesToOrder(early)).singleElement().satisfies(l -> assertThat(l.line().code()).isEqualTo("EARLY-1"));

        // a new quantity drops the quotation link and gives the line a new id; the product and its code are the same
        jdbc.update("UPDATE sales.ticket_item SET qty = 4 WHERE item_id = :i", Map.of("i", item));
        var before = tickets.findById(early).orElseThrow().items();
        tickets.replaceItemsPreservingPricing(early, before);
        assertThat(service.linesToOrder(early)).singleElement().satisfies(l -> assertThat(l.line().code()).isEqualTo("EARLY-1"));
        jdbc.update("UPDATE sales.ticket_item SET source_quotation_item_id = NULL WHERE ticket_id = :t", Map.of("t", early));
        long unlinked = tickets.findById(early).orElseThrow().items().get(0).id();
        codes.save(early, input(unlinked, "EARLY-2"), owner);
        tickets.replaceItemsPreservingPricing(early, tickets.findById(early).orElseThrow().items());
        assertThat(service.linesToOrder(early)).singleElement().satisfies(l -> assertThat(l.line().code()).isEqualTo("EARLY-2"));
    }

    @Test
    void importCorrectsAnIssuedLineInPlace_withHistory_andTheEmailFollows() {
        codes.save(ticket, input(uncoded, "WRONG-1"), owner);
        ImportRequestDto ir = service.createDrafts(ticket, null, owner).get(0);
        long line = ir.items().get(1).id();
        for (var stranger : List.of(owner, otherSalesRep, salesManager, accountUser)) {
            assertRefused(() -> codes.correct(line, "PA-200", stranger), HttpStatus.FORBIDDEN, "");
        }
        long support = mailer.seedSalesSupport("SA", false);
        long revision = service.revise(ir.id(), owner).id();
        jdbc.update("UPDATE sales.import_request SET import_step = 'RECEIVED' WHERE import_request_id = :i", Map.of("i", ir.id()));

        assertThat(codes.correct(line, "PA-200", importUser)).isTrue();
        ImportRequestDto after = service.get(ir.id(), owner);
        assertThat(after.docNumber()).isEqualTo(ir.docNumber());
        assertThat(after.version()).isEqualTo(ir.version());
        assertThat(after.importStep()).isEqualTo("RECEIVED");
        assertThat(after.items().get(1)).satisfies(i -> {
            assertThat(i.id()).isEqualTo(line);
            assertThat(i.code()).isEqualTo("PA-200");
            assertThat(i.previousCode()).isEqualTo("WRONG-1");
            assertThat(i.codeChangedByName()).isNotBlank();
            assertThat(i.codeChangedAt()).isNotNull();
        });
        assertThat(after.emailBody()).contains("PA-200").doesNotContain("WRONG-1");
        assertThat(service.get(revision, owner).items().get(1).code()).isEqualTo("PA-200"); // the open revision follows
        assertThat(jdbc.queryForObject("SELECT count(*) FROM sales.ticket_event WHERE ticket_id = :t AND message LIKE 'แก้รหัสสินค้าในใบขอซื้อ%WRONG-1 → PA-200'",
            Map.of("t", ticket), Integer.class)).isEqualTo(1);

        // request #154: Sales Support key the corrected code into their Excel too
        mailer.assertBellRecipients("IMPORT_REQUEST_REVISED", support);
        assertThat(mailer.ownAddressMails()).singleElement().satisfies(m -> {
            assertThat(m.employeeId()).isEqualTo(support);
            assertThat(m.title()).startsWith("แก้ไข IR · " + ir.docNumber() + " · ");
            assertThat(m.message()).contains("แก้รหัสสินค้า: WRONG-1 → PA-200 · 60x120 cm");
        });

        service.updateEmailDraft(ir.id(), new UpdateEmailDraftRequest(null, null, "typed by hand"), importUser);
        assertThat(codes.correct(line, "PA-201", ceoUser)).isFalse();
        assertThat(service.get(ir.id(), owner).emailBody()).isEqualTo("typed by hand");
        jdbc.update("UPDATE sales.import_request SET email_body = NULL WHERE import_request_id = :i", Map.of("i", ir.id())); // the import sheet
        assertThat(codes.correct(line, "PA-202", importUser)).isTrue();
    }

    @Test
    void anOldIrWithASeriesNameIsMarked_andItsRevisionWaitsForTheCode() {
        ImportRequestDto draft = DraftSeed.seed(jdbc, ticket, owner).get(0); // code = model, as before V293
        assertThat(draft.items()).filteredOn(ImportRequestDtos.ImportRequestItemDto::codeMissing).extracting(ImportRequestDtos.ImportRequestItemDto::code)
            .contains("Series Name").doesNotContain("PA-100");
        assertRefused(() -> service.issue(draft.id(), null, owner), HttpStatus.CONFLICT, ImportRequestService.MISSING_CODE_PREFIX);
        long line = draft.items().get(1).id();
        assertRefused(() -> codes.correct(line, "PA-200", otherSalesRep), HttpStatus.FORBIDDEN, "");
        codes.correct(line, "PA-200", owner); // a draft belongs to whoever may issue it
        assertThat(service.get(draft.id(), owner).items().get(1).codeMissing()).isFalse();
    }

    @Test
    void anOrderWithNoProjectIsCorrectableToo() {
        var orders = new NoProjectOrderService(stored, new FactoryConfigRepository(jdbc),
            new NotificationRepository(jdbc, mailer), new EmployeeAuthRepository(jdbc));
        long support = mailer.seedSalesSupport("SA", false);
        long supportInQc = mailer.seedSalesSupport("QC", true);
        mailer.seedSalesSupport("QC", false); // the grant does nothing outside the sales roles
        mailer.seedSalesSupport("PCIM", true); // import
        long left = mailer.seedSalesSupport("SA", false);
        jdbc.update("UPDATE hr.employee SET is_active = FALSE WHERE employee_id = :e", Map.of("e", left));
        long factory = jdbc.queryForObject("SELECT factory_id FROM price_catalog.factories WHERE name = 'Pin Alpha'", Map.of(), Long.class);
        long ir = orders.create(new NoProjectOrderService.CreateRequest("SAMPLE", "ให้ผู้ออกแบบ", factory, LocalDate.now().plusDays(3),
            List.of(new NoProjectOrderService.Line("Some Series", "60x60", new BigDecimal("2"), "แผ่น"),
                new NoProjectOrderService.Line("Some Series", "60x60", new BigDecimal("5"), "แผ่น"))), owner).id();
        assertThat(mailer.ownAddressMails()).extracting(RecordingSalesMailer.Mail::employeeId).containsExactlyInAnyOrder(support, supportInQc);
        assertThat(mailer.ownAddressMails().get(0).link()).isEqualTo("/my-orders?ir=" + stored.findById(ir).orElseThrow().docNumber());
        assertThat(mailer.ownAddressMails().get(0).message()).contains("สั่งเพื่อ: ", "ให้ผู้ออกแบบ", "ต้องการของ: ",
            "1. Some Series · 60x60 · 2 แผ่น\n2. Some Series · 60x60 · 5 แผ่น");
        long line = stored.findById(ir).orElseThrow().items().get(0).id();
        assertRefused(() -> codes.correct(line, "PA-9", owner), HttpStatus.FORBIDDEN, "");
        assertThat(codes.correct(line, "PA-9", importUser)).isTrue();
        assertThat(stored.findById(ir).orElseThrow().items().get(0)).satisfies(i -> {
            assertThat(i.code()).isEqualTo("PA-9");
            assertThat(i.previousCode()).isEqualTo("Some Series");
        });
        mailer.assertBellRecipients("IMPORT_REQUEST_REVISED", support, supportInQc); // told of the correction with no งาน too
        assertThat(stored.findById(ir).orElseThrow().items().get(1).code()).isEqualTo("Some Series"); // its look-alike is another product

        // import confirms the second line's own text: nothing changed for the stock Excel, so no new bell
        String revised = "SELECT count(*) FROM hr.notification WHERE type = 'IMPORT_REQUEST_REVISED'";
        int before = jdbc.queryForObject(revised, Map.of(), Integer.class);
        assertThat(codes.correct(stored.findById(ir).orElseThrow().items().get(1).id(), "Some Series", importUser)).isTrue();
        assertThat(jdbc.queryForObject(revised, Map.of(), Integer.class)).isEqualTo(before);
    }

    private static List<DealLineCodeInput> input(long item, String code) {
        return List.of(new DealLineCodeInput(item, code));
    }

    private int bells(String type, String link) {
        return jdbc.queryForObject("SELECT count(*) FROM hr.notification WHERE type = :t AND link = :l", Map.of("t", type, "l", link), Integer.class);
    }

    private static void assertRefused(ThrowingCallable call, HttpStatus status, String message) {
        assertThatThrownBy(call).isInstanceOfSatisfying(ApiException.class, e -> {
            assertThat(e.getStatus()).isEqualTo(status);
            assertThat(e.getMessage()).startsWith(message);
        });
    }
}
