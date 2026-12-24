package th.co.glr.hr.goodsloan;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.io.ByteArrayInputStream;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.Executors;
import java.util.function.Supplier;
import org.apache.poi.ss.usermodel.WorkbookFactory;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import th.co.glr.hr.auth.EmployeeAuthRepository;
import th.co.glr.hr.auth.UserPrincipal;
import th.co.glr.hr.common.ApiException;
import th.co.glr.hr.deliveryrequest.DeliveryRequestRepository;
import th.co.glr.hr.deliveryrequest.DeliveryRequestService;
import th.co.glr.hr.employee.EmployeeCodeGenerator;
import th.co.glr.hr.employee.EmployeeReferenceRepository;
import th.co.glr.hr.employee.EmployeeRepository;
import th.co.glr.hr.employee.UpsertEmployeeRequest;
import th.co.glr.hr.goodsloan.GoodsLoanDtos.ExtendRequest;
import th.co.glr.hr.goodsloan.GoodsLoanDtos.HistoryRow;
import th.co.glr.hr.goodsloan.GoodsLoanDtos.LineInput;
import th.co.glr.hr.goodsloan.GoodsLoanDtos.LoanDto;
import th.co.glr.hr.goodsloan.GoodsLoanDtos.LoanRequest;
import th.co.glr.hr.goodsloan.GoodsLoanDtos.State;
import th.co.glr.hr.goodsloan.GoodsLoanDtos.WriteOffRequest;
import th.co.glr.hr.goodsloan.GoodsReturnDtos.ReturnRequest;
import th.co.glr.hr.stock.StockEventCommand;
import th.co.glr.hr.stock.StockEventType;
import th.co.glr.hr.stock.StockLedger;
import th.co.glr.hr.stock.StockLedgers;
import th.co.glr.hr.support.AbstractPostgresIntegrationTest;

/** Spec 0032: goods lent and taken back, against a real database and the real ledger. All data is made up. */
class GoodsLoanIntegrationTest extends AbstractPostgresIntegrationTest {
    private static final LocalDate TODAY = WarehousePapers.today();

    private GoodsLoanService loans;
    private GoodsReturnService returns;
    private UserPrincipal manager;
    private UserPrincipal staff;
    private UserPrincipal rep;
    private UserPrincipal otherRep;
    private UserPrincipal account;
    private UserPrincipal importer;
    private long place;
    private long tile;
    private long dark;
    private long job;

    @BeforeEach
    void setUp() {
        var employees = new EmployeeAuthRepository(jdbc);
        var deliveries = new DeliveryRequestService(new DeliveryRequestRepository(jdbc), null, null, null, null, null, employees, null, null,
            null, null, null, null, null);
        var papers = new WarehousePapers(jdbc, deliveries, employees);
        StockLedger ledger = transactional(StockLedgers.real(jdbc));
        var loanRepo = new GoodsLoanRepository(jdbc);
        loans = transactional(new GoodsLoanService(loanRepo, papers, ledger, transactionManager));
        returns = transactional(new GoodsReturnService(new GoodsReturnRepository(jdbc), loanRepo, loans, papers, ledger, transactionManager));
        manager = person("ผู้จัดการคลัง ตัวอย่าง", "WH", "ผู้จัดการ", "warehouse");
        staff = person("พนักงานคลัง ตัวอย่าง", "WH", "พนักงาน", "warehouse");
        rep = person("คุณขาย หนึ่ง", "SA", null, "sales");
        otherRep = person("คุณขาย สอง", "SA", null, "sales");
        account = person("บัญชี ตัวอย่าง", "AC", null, "account");
        importer = person("นำเข้า ตัวอย่าง", "PCIM", null, "import");
        place = id("INSERT INTO sales.stock_place (kind, name) VALUES ('WAREHOUSE', 'โกดัง ก') RETURNING stock_place_id");
        tile = model("TL-1", "กระเบื้อง A");
        dark = model("TL-2", "กระเบื้อง B");
        transactionTemplate.executeWithoutResult(s -> ledger.post(new StockEventCommand(StockEventType.OPENING, TODAY, "demo", null, null,
            "open", manager.id(), List.of(new StockEventCommand.Line(tile, place, n("100")), new StockEventCommand.Line(dark, place, n("3"))))));
        job = id("INSERT INTO sales.ticket (code, title, created_by, customer_name) VALUES ('DL-9001', 'งานตัวอย่าง', " + rep.id()
            + ", 'คุณตัวอย่าง ก') RETURNING ticket_id");
    }

    /** AC-1, AC-2, AC-3, AC-4, AC-5: out 8, back 5, then 3. */
    @Test
    void aLoanCutsStock_isTrackedUntilEveryPieceIsBack_andClosesByItself() {
        var saved = loans.issue(loan(job, rep, TODAY.minusDays(8), TODAY.minusDays(1), line(tile, "8")), manager);
        LoanDto g = saved.goodsLoan();
        assertThat(saved.warnings()).isEmpty();
        assertThat(g.docNumber()).isEqualTo("GB-" + TODAY.format(DateTimeFormatter.ofPattern("yyMM")) + "-0001");
        assertThat(stock(tile)).isEqualByComparingTo("92");
        assertThat(g.state()).isEqualTo(State.OVERDUE);
        assertThat(g.daysLate()).isEqualTo(1);
        assertThat(counts(manager)).containsExactly(1, 1);

        var part = returns.issue(back(g, "5", "0"), manager);
        assertThat(part.goodsReturn().docNumber()).startsWith("GT-").endsWith("-0001");
        assertThat(part.goodsLoan().qtyOut()).isEqualByComparingTo("3");
        assertThat(stock(tile)).isEqualByComparingTo("97");
        refused(409, () -> returns.issue(back(g, "4", "0"), manager));
        refused(409, () -> returns.issue(back(g, "2", "2"), manager));

        ReturnRequest last = back(g, "3", "0");
        var full = returns.issue(last, manager);
        assertThat(full.goodsLoan().state()).isEqualTo(State.RETURNED);
        assertThat(stock(tile)).isEqualByComparingTo("100");
        assertThat(counts(manager)).containsExactly(0, 0);
        assertThat(full.goodsLoan().history()).extracting(HistoryRow::kind).containsExactly("RETURNED", "RETURNED", "ISSUED");
        // The answer was lost and the form sends again: the same paper, not "already returned" (AC-14).
        assertThat(returns.issue(last, manager).goodsReturn().id()).isEqualTo(full.goodsReturn().id());
        assertThat(stock(tile)).isEqualByComparingTo("100");
        refused(409, () -> returns.issue(back(g, "1", "0"), manager));
    }

    /** AC-3: due today is not late, tomorrow it is. The oldest due date is on top. */
    @Test
    void dueTodayIsNotLate_andTheListsSortAndCountOnTheirOwnTerms() {
        LoanDto today = loans.issue(loan(null, rep, TODAY.minusDays(7), TODAY, line(tile, "1")), manager).goodsLoan();
        LoanDto late = loans.issue(loan(null, rep, TODAY.minusDays(9), TODAY.minusDays(2), line(tile, "1")), manager).goodsLoan();
        assertThat(today.state()).isEqualTo(State.OUT);
        assertThat(ids(loans.list("out", null, null, null, null, null, null, manager))).containsExactly(late.id(), today.id());
        assertThat(ids(loans.list("overdue", null, null, null, null, null, null, manager))).containsExactly(late.id());
        var searched = loans.list("all", "ไม่มีคำนี้", null, null, null, null, null, manager);
        assertThat(searched.items()).isEmpty();
        assertThat(List.of(searched.outCount(), searched.overdueCount())).containsExactly(2, 1);
        assertThat(ids(loans.list("all", "tl-1", null, TODAY.minusDays(7), TODAY, null, null, manager))).containsExactly(today.id());
        refused(400, () -> loans.issue(loan(null, rep, TODAY, TODAY.plusDays(8), line(tile, "1")), manager));
        refused(400, () -> loans.issue(loan(null, rep, TODAY.plusDays(1), TODAY.plusDays(2), line(tile, "1")), manager));
    }

    /** AC-6, AC-12, AC-13, AC-17. */
    @Test
    void damagedPiecesCountAsReturnedButStayOutOfStock_andTypedItemsMoveNothing() {
        LoanDto g = loans.issue(loan(null, rep, TODAY, null, line(tile, "10")), manager).goodsLoan();
        var saved = returns.issue(back(g, "8", "1"), manager);
        assertThat(saved.goodsLoan().qtyOut()).isEqualByComparingTo("1");
        assertThat(stock(tile)).isEqualByComparingTo("98");
        assertThat(GoodsReturnDocument.html(saved.goodsReturn())).contains("ชำรุด").contains("อ้างอิงใบยืม " + g.docNumber())
            .contains("<b>9</b>").contains("F-WH-001(2)");
        // Only damaged pieces: no ledger event, and a cancel reverses nothing.
        var broken = returns.issue(back(g, "0", "1"), manager);
        assertThat(broken.goodsLoan().state()).isEqualTo(State.RETURNED);
        assertThat(returns.cancel(broken.goodsReturn().id(), "คีย์ผิดใบ", manager).goodsLoan().qtyOut()).isEqualByComparingTo("1");
        assertThat(stock(tile)).isEqualByComparingTo("98");

        // Typed in: printed and tracked, no stock. Lending more than the place holds is said, never refused.
        int events = events();
        LoanDto typed = loans.issue(loan(null, rep, TODAY, null, new LineInput(null, null, "แผ่นตัวอย่าง คละสี", n("2"), null, null, null)),
            manager).goodsLoan();
        assertThat(typed.qtyOut()).isEqualByComparingTo("2");
        assertThat(GoodsLoanDocument.html(typed)).contains("F-WH-012(1)").contains("0.00").contains("ภายใน 7 วัน");
        loans.cancel(typed.id(), "คีย์ผิดใบ", manager);
        assertThat(events()).isEqualTo(events);
        var shortStock = loans.issue(loan(null, rep, TODAY, null, line(dark, "5")), manager);
        assertThat(shortStock.warnings()).singleElement().satisfies(w -> {
            assertThat(w.itemCode()).isEqualTo("TL-2");
            assertThat(w.onHand()).isEqualByComparingTo("-2");
        });
    }

    /** AC-9, AC-10, AC-12: extend, close, undo; a return cancelled on a closed loan opens it. */
    @Test
    void aLoanIsExtended_closed_andOpenedAgain_withoutMovingStock() {
        LoanDto g = loans.issue(loan(null, rep, TODAY.minusDays(8), TODAY.minusDays(1), line(tile, "8")), manager).goodsLoan();
        refused(400, () -> loans.extend(g.id(), new ExtendRequest(TODAY.plusDays(8), "ลูกค้าขอดูอีกครั้ง"), manager));
        refused(400, () -> loans.extend(g.id(), new ExtendRequest(TODAY.plusDays(7), "สั้น"), manager));
        LoanDto longer = loans.extend(g.id(), new ExtendRequest(TODAY.plusDays(7), "ลูกค้าขอดูอีกครั้ง"), manager);
        assertThat(longer.state()).isEqualTo(State.OUT);
        assertThat(longer.history().get(0)).satisfies(h -> {
            assertThat(h.kind()).isEqualTo("EXTENDED");
            assertThat(h.oldDueOn()).isEqualTo(TODAY.minusDays(1));
            assertThat(h.newDueOn()).isEqualTo(TODAY.plusDays(7));
            assertThat(h.actorName()).contains("ผู้จัดการคลัง");
        });

        var part = returns.issue(back(g, "5", "0"), manager);
        refused(409, () -> loans.writeOff(g.id(), new WriteOffRequest("LOST", "หายที่หน้างาน", n("8")), manager));
        LoanDto closed = loans.writeOff(g.id(), new WriteOffRequest("LOST", "หายที่หน้างาน", n("3")), manager);
        assertThat(closed.state()).isEqualTo(State.WRITTEN_OFF);
        assertThat(closed.lines().get(0).qtyClosed()).isEqualByComparingTo("3");
        assertThat(closed.qtyOut()).isEqualByComparingTo("0");
        assertThat(counts(manager)).containsExactly(0, 0);
        refused(409, () -> returns.issue(back(g, "3", "0"), manager));
        refused(409, () -> loans.cancel(g.id(), "ออกผิดใบ", manager));

        var undone = returns.cancel(part.goodsReturn().id(), "นับผิดจำนวน", manager);
        assertThat(undone.goodsLoan().qtyOut()).isEqualByComparingTo("8");
        assertThat(undone.goodsLoan().history()).extracting(HistoryRow::kind)
            .containsExactlyInAnyOrder("ISSUED", "EXTENDED", "RETURNED", "WRITTEN_OFF", "RETURN_CANCELLED", "REOPENED");
        assertThat(stock(tile)).isEqualByComparingTo("92");
        refused(409, () -> returns.cancel(part.goodsReturn().id(), "นับผิดจำนวน", manager));

        // Closed with nothing returned, found again, then received: stock rises once.
        loans.writeOff(g.id(), new WriteOffRequest("OTHER", "ตามหาไม่พบ", n("8")), manager);
        refused(409, () -> loans.cancel(g.id(), "ออกผิดใบ", manager));
        loans.undoWriteOff(g.id(), "พบของแล้ว", manager);
        refused(409, () -> loans.undoWriteOff(g.id(), "พบของแล้ว", manager));
        returns.issue(back(g, "8", "0"), manager);
        assertThat(stock(tile)).isEqualByComparingTo("100");
    }

    /** AC-11, AC-12: the return first, then the loan; stock is as before both, and the numbers are spent. */
    @Test
    void cancellingPutsStockBack_onlyWithNoActiveReturn_andNeverReusesANumber() {
        LoanDto g = loans.issue(loan(null, rep, TODAY, null, line(tile, "8")), manager).goodsLoan();
        var back = returns.issue(back(g, "5", "0"), manager).goodsReturn();
        assertThat(refused(409, () -> loans.cancel(g.id(), "ออกผิดใบ", manager))).contains(back.docNumber());
        returns.cancel(back.id(), "ออกผิดใบ", manager);
        assertThat(stock(tile)).isEqualByComparingTo("92");
        refused(400, () -> loans.cancel(g.id(), "ผิด", manager));
        LoanDto gone = loans.cancel(g.id(), "ออกผิดใบ", manager);
        assertThat(gone.state()).isEqualTo(State.CANCELLED);
        assertThat(stock(tile)).isEqualByComparingTo("100");
        assertThat(GoodsLoanDocument.html(gone)).contains("ใบยืมสินค้า (ยกเลิก)");
        refused(409, () -> loans.extend(g.id(), new ExtendRequest(TODAY.plusDays(7), "ขอเวลาเพิ่ม"), manager));
        assertThat(loans.issue(loan(null, rep, TODAY, null, line(tile, "1")), manager).goodsLoan().docNumber()).endsWith("-0002");
        refused(409, () -> loans.setNext("GB", 2, manager));
        assertThat(loans.setNext("GB", 50, manager).next()).isEqualTo(50);
    }

    /** AC-2, AC-14: together or not at all, and once. */
    @Test
    void theSameFormMakesOnePaper_andARefusedMoveLeavesNone() throws Exception {
        LoanRequest form = loan(null, rep, TODAY, null, line(tile, "8"));
        List<Long> made = atOnce(() -> loans.issue(form, manager).goodsLoan().id(), () -> loans.issue(form, manager).goodsLoan().id());
        assertThat(made).hasSize(2).allMatch(made.get(0)::equals);
        assertThat(stock(tile)).isEqualByComparingTo("92");
        refused(409, () -> loans.issue(new LoanRequest(form.clientKey(), null, rep.id(), null, "SHOP", null, "ร้านอื่น", null, null, null, null,
            place, TODAY, null, null, form.lines()), manager));

        jdbc.update("UPDATE sales.stock_model SET archived_at = now() WHERE stock_model_id = :m", Map.of("m", dark));
        refused(409, () -> loans.issue(loan(null, rep, TODAY, null, line(tile, "1"), line(dark, "1")), manager));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM sales.goods_loan", Map.of(), Integer.class)).isEqualTo(1);
        assertThat(stock(tile)).isEqualByComparingTo("92");
    }

    /** AC-5: two people take back the last pieces at once; and goods come back to a model and place closed meanwhile. */
    @Test
    void theLastPiecesComeBackOnce_evenAtTheSameMoment_andToAnArchivedPlace() throws Exception {
        LoanDto g = loans.issue(loan(null, rep, TODAY, null, line(tile, "8"), line(dark, "2")), manager).goodsLoan();
        jdbc.update("UPDATE sales.stock_model SET archived_at = now()", Map.of());
        jdbc.update("UPDATE sales.stock_place SET archived_at = now()", Map.of());
        ReturnRequest a = back(g, "8", "0");
        ReturnRequest b = back(g, "8", "0");
        List<Object> answers = atOnce(() -> attempt(a), () -> attempt(b));
        assertThat(answers).containsExactlyInAnyOrder("ok", 409);
        assertThat(stock(tile)).isEqualByComparingTo("100");
        long foreign = loans.get(g.id(), manager).lines().get(1).id();
        refused(400, () -> returns.issue(new ReturnRequest(UUID.randomUUID(), "LOAN", g.id(), null, null, null, null, null, null, place, TODAY,
            null, List.of(good(foreign, "1"), good(foreign, "1"))), manager));
    }

    /** AC-7, AC-8, AC-17: with no loan. */
    @Test
    void aReturnWithNoLoanRaisesStockByTheGoodPieces_andShowsOnItsJob() {
        var pile = returns.issue(new ReturnRequest(UUID.randomUUID(), "PILE", null, null, null, null, null, null, null, place, TODAY,
            "เก็บจากกองคืน", List.of(piece(tile, "3", "0", "ของเหลือจากหน้างาน"), piece(tile, "2", "1", "ไม่ทราบที่มา"),
                new GoodsReturnDtos.LineInput(null, null, null, "แผ่นตัวอย่าง", n("1"), null, "ไม่ทราบที่มา"))), manager);
        assertThat(stock(tile)).isEqualByComparingTo("105");
        assertThat(pile.goodsLoan()).isNull();
        // The list says what went into stock: the typed in item is good but never does.
        assertThat(returns.list(null, null, null, null, null, null, null, manager).items()).singleElement()
            .satisfies(r -> assertThat(List.of(r.qtyGood(), r.qtyDamaged(), r.qtyStocked())).usingElementComparator(BigDecimal::compareTo).containsExactly(n("6"), n("1"), n("5")));
        assertThat(jdbc.queryForObject("SELECT reason FROM sales.stock_event ORDER BY stock_event_id DESC LIMIT 1", Map.of(), String.class))
            .isEqualTo("รับคืนจากกองคืน · เก็บจากกองคืน · ของเหลือจากหน้างาน · ไม่ทราบที่มา");
        assertThat(GoodsReturnDocument.html(pile.goodsReturn())).contains("ลูกค้าทั่วไป").contains("<b>7</b>");

        ReturnRequest unnamed = new ReturnRequest(UUID.randomUUID(), "CUSTOMER", null, job, null, null, null, null, null, place, TODAY, null,
            List.of(piece(tile, "4", "0", "สีไม่ตรง")));
        refused(400, () -> returns.issue(unnamed, manager));
        var sent = returns.issue(new ReturnRequest(UUID.randomUUID(), "CUSTOMER", null, job, null, "คุณตัวอย่าง ก", null, null, "คนขับ", place,
            TODAY, null, unnamed.lines()), manager).goodsReturn();
        refused(400, () -> returns.issue(new ReturnRequest(UUID.randomUUID(), "PILE", null, null, null, null, null, null, null, place, TODAY,
            null, List.of(piece(tile, "1", "0", " "))), manager));
        for (UserPrincipal reader : List.of(account, rep, staff)) {
            assertThat(returns.list(null, null, job, null, null, null, null, reader).items()).extracting(GoodsReturnDtos.Row::docNumber)
                .containsExactly(sent.docNumber());
        }
        assertThat(returns.list(null, null, null, null, null, null, null, otherRep).items()).isEmpty();
        refused(403, () -> returns.get(pile.goodsReturn().id(), rep));

        // Cancelling when the pieces have left since: allowed, and said.
        loans.issue(loan(null, rep, TODAY, null, line(tile, "108")), manager);
        assertThat(returns.cancel(sent.id(), "ลูกค้าไม่ได้คืน", manager).warnings()).singleElement()
            .satisfies(w -> assertThat(w.onHand()).isEqualByComparingTo("-3"));
    }

    /** AC-15: the manager writes; a rep reads the papers of their งาน and the loans they borrowed; import reads none. */
    @Test
    void onlyTheManagerWrites_andEachReaderSeesTheirOwn() {
        LoanDto ofJob = loans.issue(loan(job, otherRep, TODAY, null, line(tile, "1")), manager).goodsLoan();
        LoanDto borrowed = loans.issue(loan(null, rep, TODAY, null, line(tile, "1")), manager).goodsLoan();
        LoanDto neither = loans.issue(loan(null, otherRep, TODAY, null, line(tile, "1")), manager).goodsLoan();
        var back = returns.issue(back(borrowed, "1", "0"), manager).goodsReturn();

        assertThat(ids(loans.list("all", null, null, null, null, null, null, rep))).containsExactly(borrowed.id(), ofJob.id());
        assertThat(counts(rep)).containsExactly(1, 0);
        assertThat(ids(loans.list("all", null, null, null, null, null, null, otherRep))).containsExactly(neither.id(), ofJob.id());
        refused(403, () -> loans.get(neither.id(), rep));
        refused(404, () -> loans.get(-1, rep));
        assertThat(returns.get(back.id(), rep).lines().get(0).qtyAtPlace()).isNull();
        assertThat(returns.get(back.id(), manager).lines().get(0).qtyAtPlace()).isNotNull();
        refused(403, () -> returns.get(back.id(), otherRep));
        assertThat(ids(loans.list(null, null, null, null, null, null, null, account))).hasSize(3);
        assertThat(ids(loans.list(null, null, null, null, null, null, null, staff))).hasSize(3);
        refused(403, () -> loans.list(null, null, null, null, null, null, null, importer));
        refused(403, () -> returns.list(null, null, null, null, null, null, null, importer));

        for (UserPrincipal who : List.of(staff, rep, account, importer)) {
            refused(403, () -> loans.issue(loan(null, rep, TODAY, null, line(tile, "1")), who));
            refused(403, () -> loans.extend(ofJob.id(), new ExtendRequest(TODAY.plusDays(7), "ขอเวลาเพิ่ม"), who));
            refused(403, () -> loans.writeOff(ofJob.id(), new WriteOffRequest("LOST", "หายไปแล้ว", n("1")), who));
            refused(403, () -> loans.undoWriteOff(ofJob.id(), "พบของแล้ว", who));
            refused(403, () -> loans.cancel(ofJob.id(), "ออกผิดใบ", who));
            refused(403, () -> returns.issue(back(ofJob, "1", "0"), who));
            refused(403, () -> returns.cancel(back.id(), "ออกผิดใบ", who));
            refused(403, () -> loans.borrowers("", who));
            refused(403, () -> loans.jobs("", "loan", who));
            refused(403, () -> loans.places(who));
            refused(403, () -> loans.models("", place, who));
            refused(403, () -> loans.nextNumber("GT", who));
        }
        assertThat(loans.jobs("ตัวอย่าง", "loan", manager)).singleElement().satisfies(j -> assertThat(j.ticketId()).isEqualTo(job));
        assertThat(loans.borrowers("ขาย", manager)).extracting(GoodsLoanDtos.BorrowerChoice::name).containsExactlyInAnyOrder("คุณขาย หนึ่ง", "คุณขาย สอง");
        assertThat(loans.models("tl-", place, manager)).extracting(GoodsLoanDtos.ModelChoice::id).containsExactly(tile, dark);
        assertThat(loans.places(manager)).extracting(GoodsLoanDtos.PlaceChoice::name).contains("โกดัง ก");
    }

    /** AC-16: amounts, and both files. */
    @Test
    void pricesAreAllOrNone_andTheWorkbookReadsBack() throws Exception {
        LineInput priced = new LineInput(tile, null, null, n("4"), n("3"), n("305.55"), null);
        refused(400, () -> loans.issue(loan(null, rep, TODAY, null, priced, line(dark, "1")), manager));
        refused(400, () -> loans.issue(loan(null, rep, TODAY, null, line(tile, "1"), line(tile, "1")), manager));
        LoanDto g = loans.issue(loan(job, rep, TODAY, null, priced), manager).goodsLoan();
        assertThat(g.netAmount()).isEqualByComparingTo("916.65");
        assertThat(g.vatAmount()).isEqualByComparingTo("64.17");
        assertThat(g.totalAmount()).isEqualByComparingTo("980.82");
        assertThat(stock(tile)).isEqualByComparingTo("97");
        try (var wb = WorkbookFactory.create(new ByteArrayInputStream(GoodsLoanDocument.xlsx(g)))) {
            assertThat(wb.getSheetAt(0).getRow(4).getCell(5).getStringCellValue()).contains(g.docNumber());
        }
        var back = returns.issue(back(g, "2", "1"), manager).goodsReturn();
        try (var wb = WorkbookFactory.create(new ByteArrayInputStream(GoodsReturnDocument.xlsx(back)))) {
            assertThat(wb.getSheetAt(0).getRow(4).getCell(4).getStringCellValue()).contains(back.docNumber());
        }
    }

    // ── helpers ────────────────────────────────────────────────────────────────────────────

    private LoanRequest loan(Long ticketId, UserPrincipal borrower, LocalDate on, LocalDate due, LineInput... lines) {
        return new LoanRequest(UUID.randomUUID(), ticketId, borrower.id(), null, "CUSTOMER", null, "คุณตัวอย่าง ก", null, null, null, null,
            place, on, due, null, List.of(lines));
    }

    private static LineInput line(long model, String qty) {
        return new LineInput(model, null, null, n(qty), null, null, null);
    }

    /** Takes back pieces of the loan's first line. */
    private ReturnRequest back(LoanDto g, String good, String damaged) {
        return new ReturnRequest(UUID.randomUUID(), "LOAN", g.id(), null, null, null, null, null, null, place, TODAY, null,
            List.of(new GoodsReturnDtos.LineInput(g.lines().get(0).id(), null, null, null, n(good), n(damaged), "คืนของที่ยืม")));
    }

    private static GoodsReturnDtos.LineInput good(long loanLine, String qty) {
        return new GoodsReturnDtos.LineInput(loanLine, null, null, null, n(qty), null, "คืนของที่ยืม");
    }

    private static GoodsReturnDtos.LineInput piece(long model, String good, String damaged, String reason) {
        return new GoodsReturnDtos.LineInput(null, model, null, null, n(good), n(damaged), reason);
    }

    private Object attempt(ReturnRequest r) {
        try {
            returns.issue(r, manager);
            return "ok";
        } catch (ApiException e) {
            return e.getStatus().value();
        }
    }

    private static <T> List<T> atOnce(Callable<T> a, Callable<T> b) throws Exception {
        var pool = Executors.newFixedThreadPool(2);
        try {
            List<T> out = new ArrayList<>();
            for (var f : pool.invokeAll(List.of(a, b))) {
                out.add(f.get());
            }
            return out;
        } finally {
            pool.shutdownNow();
        }
    }

    private List<Integer> counts(UserPrincipal who) {
        var p = loans.list("out", null, null, null, null, null, null, who);
        return List.of(p.outCount(), p.overdueCount());
    }

    private static List<Long> ids(GoodsLoanDtos.Page p) {
        return p.items().stream().map(GoodsLoanDtos.Row::id).toList();
    }

    private int events() {
        return jdbc.queryForObject("SELECT count(*) FROM sales.stock_event", Map.of(), Integer.class);
    }

    private BigDecimal stock(long model) {
        return jdbc.queryForObject("SELECT COALESCE(sum(qty), 0) FROM sales.stock_on_hand WHERE stock_model_id = :m", Map.of("m", model),
            BigDecimal.class);
    }

    private static BigDecimal n(String v) {
        return new BigDecimal(v);
    }

    private static String refused(int status, Supplier<?> call) {
        var said = new String[1];
        assertThatThrownBy(call::get).isInstanceOfSatisfying(ApiException.class, e -> {
            assertThat(e.getStatus().value()).isEqualTo(status);
            said[0] = e.getMessage();
        });
        return said[0];
    }

    private long model(String code, String name) {
        return jdbc.queryForObject("INSERT INTO sales.stock_model (brand, code, size_label, name, created_by) VALUES ('Aurora', :c, '60x60', :n, :by)"
            + " RETURNING stock_model_id", Map.of("c", code, "n", name, "by", manager.id()), Long.class);
    }

    private long id(String insert) {
        return jdbc.queryForObject(insert, Map.of(), Long.class);
    }

    private UserPrincipal person(String name, String division, String position, String role) {
        var employees = new EmployeeRepository(jdbc, new EmployeeReferenceRepository(jdbc), new EmployeeCodeGenerator(jdbc));
        String divisionName = Map.of("WH", "คลังสินค้า", "SA", "แผนกขาย", "AC", "บัญชี", "PCIM", "ฝ่ายนำเข้า").get(division);
        long id = employees.create(new UpsertEmployeeRequest(null, null, name, null, null, null, null, null, null, null,
            UUID.randomUUID() + "@glr.co.th", null, division, divisionName, divisionName, position, null, null, "ACT", n("30000"), null, null,
            null, null, null, null, null));
        return new UserPrincipal(id, id + "@glr.co.th", name, role, id, true, TODAY, false, null, false);
    }
}
