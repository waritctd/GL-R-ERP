package th.co.glr.hr.stock;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.function.Supplier;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.transaction.IllegalTransactionStateException;
import th.co.glr.hr.auth.UserPrincipal;
import th.co.glr.hr.common.ApiException;
import th.co.glr.hr.stock.StockEventCommand.Line;
import th.co.glr.hr.support.AbstractPostgresIntegrationTest;

/** Spec 0031: the ledger, its reads and the tie to the catalogue, against a real database. All data is made up. */
class StockLedgerIntegrationTest extends AbstractPostgresIntegrationTest {
    private static final LocalDate TODAY = LocalDate.now(ZoneId.of("Asia/Bangkok"));

    private StockLedger ledger;
    private StockRepository stock;
    private StockService service;
    private long clerk;
    private long placeA;
    private long placeB;
    private long shop;
    private long tile;

    @BeforeEach
    void setUp() {
        ledger = transactional(new StockLedger(new StockLedgerRepository(jdbc)));
        stock = new StockRepository(jdbc);
        service = new StockService(stock);
        clerk = id("INSERT INTO hr.employee (employee_code, first_name_th, last_name_th, is_active)"
            + " VALUES ('ST-1', 'พนักงาน', 'ตัวอย่าง', TRUE) RETURNING employee_id");
        placeA = id("INSERT INTO sales.stock_place (kind, name) VALUES ('WAREHOUSE', 'โกดัง ก') RETURNING stock_place_id");
        placeB = id("INSERT INTO sales.stock_place (kind, name) VALUES ('WAREHOUSE', 'โกดัง ข') RETURNING stock_place_id");
        shop = id("INSERT INTO sales.stock_place (kind, name) VALUES ('SHOP', 'ร้าน ก') RETURNING stock_place_id");
        tile = model("TL-1", "กระเบื้อง A", "2.78", "4");
    }

    /** AC-1, AC-2, AC-5, AC-6, AC-8, AC-12, AC-13. */
    @Test
    void everyPlaceIsTheSumOfItsLines_andGoodsMayLeaveAPlaceThatShowsLess() {
        post(StockEventType.OPENING, "file.xlsx", "open", line(tile, placeA, "300"), line(tile, placeB, "20"));
        PostedEvent moved = post(StockEventType.TRANSFER, "ย้าย", "move", line(tile, placeA, "-40"), line(tile, placeB, "40"));
        assertThat(moved.results()).extracting(r -> r.onHandAfter().intValue()).containsExactly(260, 60);
        PostedEvent loan = post(StockEventType.LOAN_OUT, null, "loan:1:issue", line(tile, placeB, "-72.5"));
        assertThat(loan.results().get(0).onHandAfter()).isEqualByComparingTo("-12.5");
        assertThat(loan.results().get(0).negative()).isTrue();

        var detail = service.model(tile, user("warehouse"));
        assertThat(detail.places()).extracting(StockDtos.PlaceQty::name).containsExactly("โกดัง ก", "โกดัง ข");
        assertThat(detail.places()).extracting(p -> p.qty().toPlainString()).containsExactly("260.00", "-12.50");
        assertThat(detail.model().onHand()).isEqualByComparingTo("247.5");
        assertThat(detail.model().onHandSqm()).isEqualByComparingTo("89.0"); // 247.5 / 2.78 = 89.03
        assertThat(detail.model().onHandBoxes()).isEqualByComparingTo("62"); // 61.875, half up
        assertThat(detail.model().negative()).isTrue();
        assertThat(detail.model().counted()).isFalse();
        assertThat(detail.model().lastChangedAt()).isNotNull();

        var history = service.movements(tile, 0, 2, user("sales"));
        assertThat(history.total()).isEqualTo(5);
        assertThat(history.items()).extracting(StockDtos.MovementRow::type)
            .containsExactly(StockEventType.LOAN_OUT, StockEventType.TRANSFER);
        assertThat(history.items().get(0).after()).isEqualByComparingTo("-12.5");
        assertThat(history.items().get(0).who()).isEqualTo("พนักงาน ตัวอย่าง");
        assertThat(service.movements(tile, 1, 2, user("sales")).items().get(1).after()).isEqualByComparingTo("20");
        assertThat(service.movements(tile, 9, 2, user("sales")).items()).isEmpty();

        // A missing rate shows no converted number; the flag goes when no place is below zero.
        long bare = model("", "กระเบื้อง ไม่มีรหัส 100%", null, null);
        var found = service.models(" 100% ", null, 500, user("ceo"));
        assertThat(found.items()).extracting(StockDtos.ModelRow::id).containsExactly(bare);
        assertThat(found.items().get(0).onHand()).isEqualByComparingTo("0");
        assertThat(found.items().get(0).onHandSqm()).isNull();
        assertThat(found.size()).isEqualTo(StockService.PAGE_SIZE);
        post(StockEventType.LOAN_RETURN, null, "loan:1:back", line(tile, placeB, "72.5"));
        assertThat(service.models("tl-1", 0, 50, user("import")).items().get(0).negative()).isFalse();

        for (String role : List.of("hr", "qc", "employee")) {
            refused(403, () -> service.models(null, null, null, user(role)));
            refused(403, () -> service.model(tile, user(role)));
            refused(403, () -> service.movements(tile, null, null, user(role)));
        }
        refused(404, () -> service.movements(-1, null, null, user("account")));
        assertThat(service.models(null, null, null, user("sales_manager")).total()).isEqualTo(2);
    }

    /** AC-3, AC-4. */
    @Test
    void aRetryMovesStockOnce_aMistakeIsReversedOnce_andRowsCannotBeChanged() {
        PostedEvent first = post(StockEventType.OPENING, "file.xlsx", "k1", line(tile, placeB, "5"), line(tile, placeA, "10"));
        post(StockEventType.RECEIPT, null, "k2", line(tile, placeA, "7"));
        assertThat(post(StockEventType.OPENING, "file.xlsx", "k1", line(tile, placeA, "10.00"), line(tile, placeB, "5")))
            .isEqualTo(first); // also the quantity as it was then, not 17
        refused(409, () -> post(StockEventType.OPENING, "file.xlsx", "k1", line(tile, placeA, "11"), line(tile, placeB, "5")));
        refused(409, () -> post(StockEventType.RECEIPT, null, "k1", line(tile, placeA, "10"), line(tile, placeB, "5")));

        PostedEvent undone = reverse(first.stockEventId(), "undo");
        assertThat(reverse(first.stockEventId(), "undo")).isEqualTo(undone);
        assertThat(undone.results()).extracting(r -> r.onHandAfter().intValue()).containsExactly(7, 0);
        refused(409, () -> reverse(first.stockEventId(), "undo again"));
        refused(409, () -> reverse(undone.stockEventId(), "undo the undo"));
        refused(404, () -> reverse(-1, "nothing"));

        for (String table : List.of("stock_event", "stock_movement")) {
            assertThatThrownBy(() -> jdbc.update("DELETE FROM sales." + table, Map.of())).hasMessageContaining("append only");
            assertThatThrownBy(() -> jdbc.update("TRUNCATE sales." + table + " CASCADE", Map.of())).hasMessageContaining("append only");
        }
        assertThatThrownBy(() -> jdbc.update("UPDATE sales.stock_movement SET qty_delta = 1", Map.of()))
            .hasMessageContaining("append only");
        assertThatThrownBy(() -> jdbc.update("UPDATE sales.stock_event SET reason = 'x'", Map.of()))
            .hasMessageContaining("append only");

        // What the ledger refuses, and that it never runs outside the caller's transaction.
        refused(400, () -> post(StockEventType.LOAN_OUT, null, "b1", line(tile, placeA, "1")));
        refused(400, () -> post(StockEventType.RECEIPT, null, "b2", line(tile, placeA, "1.234")));
        refused(400, () -> post(StockEventType.RETURN, " ", "b3", line(tile, placeA, "1")));
        refused(400, () -> post(StockEventType.TRANSFER, "ย้าย", "b4", line(tile, placeA, "-2"), line(tile, placeB, "1")));
        refused(400, () -> post(StockEventType.CONSIGN_SALE, null, "b5", line(tile, placeA, "-1")));
        refused(400, () -> post(StockEventType.RECEIPT, null, "b6", line(tile, placeA, "1"), line(tile, placeA, "2")));
        refused(404, () -> post(StockEventType.RECEIPT, null, "b7", line(-1, placeA, "1")));
        assertThatThrownBy(() -> ledger.post(command(StockEventType.RECEIPT, null, "b8", line(tile, placeA, "1"))))
            .isInstanceOf(IllegalTransactionStateException.class);
        assertThat(post(StockEventType.CONSIGN_SALE, null, "shop", line(tile, shop, "-1")).results().get(0).negative()).isTrue();
    }

    /** AC-16. */
    @Test
    void goodsComeBackToAnArchivedModelAndPlace_andTheModelIsShownAgain() {
        post(StockEventType.OPENING, "file.xlsx", "open", line(tile, placeA, "12"));
        PostedEvent loan = post(StockEventType.LOAN_OUT, null, "loan:1:issue", line(tile, placeA, "-12"));
        jdbc.update("UPDATE sales.stock_model SET archived_at = now()", Map.of());
        jdbc.update("UPDATE sales.stock_place SET archived_at = now() WHERE stock_place_id = :p", Map.of("p", placeA));
        assertThat(service.models(null, null, null, user("sales")).items()).isEmpty();
        refused(409, () -> post(StockEventType.LOAN_OUT, null, "loan:2:issue", line(tile, placeB, "-1")));

        PostedEvent back = post(StockEventType.LOAN_RETURN, null, "loan:1:back", line(tile, placeA, "12"));
        assertThat(service.models(null, null, null, user("sales")).total()).isEqualTo(1);
        assertThat(service.model(tile, user("sales")).places()).extracting(StockDtos.PlaceQty::name).containsExactly("โกดัง ก");
        reverse(back.stockEventId(), "loan:1:back:undo");
        assertThat(service.models(null, null, null, user("sales")).items()).isEmpty();
        reverse(loan.stockEventId(), "loan:1:cancel");
        assertThat(service.models("tl-1", null, null, user("sales")).items().get(0).onHand()).isEqualByComparingTo("12");
    }

    /** AC-7. */
    @Test
    void twoChangesAtOnceAreBothKept_andTheLaterSeesTheEarlier() throws Exception {
        long other = model("TL-2", "กระเบื้อง B", null, null);
        CountDownLatch firstWrote = new CountDownLatch(1);
        CountDownLatch letGo = new CountDownLatch(1);
        try (var pool = Executors.newFixedThreadPool(2)) {
            var first = pool.submit(() -> transactionTemplate.execute(s -> {
                var r = ledger.post(command(StockEventType.RECEIPT, null, "t1", line(tile, placeA, "10"), line(other, placeA, "1")));
                firstWrote.countDown();
                await(letGo);
                return r;
            }));
            assertThat(firstWrote.await(20, TimeUnit.SECONDS)).isTrue();
            // Lines given in the other order: the lock order is the ledger's own, so this waits and never deadlocks.
            var second = pool.submit(() -> post(StockEventType.RECEIPT, null, "t2", line(other, placeA, "1"), line(tile, placeA, "5")));
            Thread.sleep(300);
            assertThat(second.isDone()).isFalse();
            letGo.countDown();
            assertThat(first.get(20, TimeUnit.SECONDS).results().get(0).onHandAfter()).isEqualByComparingTo("10");
            assertThat(second.get(20, TimeUnit.SECONDS).results().get(0).onHandAfter()).isEqualByComparingTo("15");
        }
    }

    /** AC-14. */
    @Test
    void aNewPriceImportKeepsTheTie() {
        long oldPrice = insertCatalogProduct("โรงงานตัวอย่าง", "TH", "TL-1", new BigDecimal("10"), "THB", "per_piece");
        jdbc.update("""
            UPDATE sales.stock_model SET catalog_code = 'TL-1',
                   catalog_factory_id = (SELECT factory_id FROM price_catalog.product_prices WHERE price_id = :p)
             WHERE stock_model_id = :m
            """, Map.of("p", oldPrice, "m", tile));
        long ticket = id("INSERT INTO sales.ticket (code, title, status, created_by) VALUES ('T-1', 'งานตัวอย่าง', 'draft', "
            + clerk + ") RETURNING ticket_id");
        long item = id("INSERT INTO sales.ticket_item (ticket_id, brand, model, qty, unit, sort_order, catalog_price_id) VALUES ("
            + ticket + ", 'B', 'M', 1, 'แผ่น', 0, " + oldPrice + ") RETURNING item_id");
        assertThat(stock.findCurrentPriceId(tile)).contains(oldPrice);

        jdbc.update("UPDATE price_catalog.price_list_versions SET status = 'ARCHIVED'", Map.of());
        long newPrice = insertCatalogProduct("โรงงานตัวอย่าง", "TH", "TL-1", new BigDecimal("12"), "THB", "per_piece");

        assertThat(stock.findCurrentPriceId(tile)).contains(newPrice);
        assertThat(stock.findModelIdForTicketItem(item)).contains(tile);
    }

    private PostedEvent post(StockEventType type, String reason, String key, Line... lines) {
        return transactionTemplate.execute(s -> ledger.post(command(type, reason, key, lines)));
    }

    private PostedEvent reverse(long eventId, String key) {
        return transactionTemplate.execute(s -> ledger.reverse(eventId, "คีย์ผิด", key, clerk));
    }

    private StockEventCommand command(StockEventType type, String reason, String key, Line... lines) {
        return new StockEventCommand(type, TODAY, reason, null, null, key, clerk, List.of(lines));
    }

    private static Line line(long model, long place, String qty) {
        return new Line(model, place, new BigDecimal(qty));
    }

    private static void refused(int status, Supplier<?> call) {
        assertThatThrownBy(call::get).isInstanceOfSatisfying(ApiException.class,
            e -> assertThat(e.getStatus().value()).isEqualTo(status));
    }

    private static void await(CountDownLatch latch) {
        try {
            latch.await(20, TimeUnit.SECONDS);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    private long model(String code, String name, String perSqm, String perBox) {
        return jdbc.queryForObject("""
            INSERT INTO sales.stock_model (brand, code, size_label, name, pcs_per_sqm, pcs_per_box, created_by)
            VALUES ('Aurora', :code, '60x60', :name, :sqm::numeric, :box::numeric, :by) RETURNING stock_model_id
            """, new MapSqlParameterSource("code", code).addValue("name", name).addValue("sqm", perSqm)
                .addValue("box", perBox).addValue("by", clerk), Long.class);
    }

    private long id(String insert) {
        return jdbc.queryForObject(insert, Map.of(), Long.class);
    }

    private static UserPrincipal user(String role) {
        return new UserPrincipal(1, "u@glr.co.th", "U", role, 1L, true, TODAY, false, null, false);
    }
}
