package th.co.glr.hr.dealquotation;

import static org.assertj.core.api.Assertions.assertThat;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.http.HttpStatus;
import th.co.glr.hr.auth.UserPrincipal;
import th.co.glr.hr.customer.ContactRepository;
import th.co.glr.hr.customer.CustomerDto;
import th.co.glr.hr.customer.CustomerRepository;
import th.co.glr.hr.dealparty.DealPartyDtos.AddPartyRequest;
import th.co.glr.hr.dealparty.DealPartyDtos.BidOutcomeRequest;
import th.co.glr.hr.dealparty.DealPartyDtos.BidOutcomeResult;
import th.co.glr.hr.dealparty.DealPartyDtos.DealPartyDto;
import th.co.glr.hr.dealparty.DealPartyRepository;
import th.co.glr.hr.dealparty.DealPartyService;
import th.co.glr.hr.employee.EmployeeCodeGenerator;
import th.co.glr.hr.employee.EmployeeReferenceRepository;
import th.co.glr.hr.employee.EmployeeRepository;
import th.co.glr.hr.pricingrequest.PricingRequestRequests;
import th.co.glr.hr.pricingrequest.QuantityType;
import th.co.glr.hr.ticket.DealStage;
import th.co.glr.hr.ticket.TicketEventKind;
import th.co.glr.hr.ticket.TicketRepository;
import th.co.glr.hr.ticket.TicketSummaryDto;

/**
 * DealPartyService against a real database: add-on order (สั่งเพิ่ม) authorisation and numbering, the order-chain
 * money endpoint (import never sees a price), and the party access rules.
 */
class DealPartyIntegrationTest extends AbstractDealDirectQuotationIntegrationTest {
    private DealPartyService partyService;
    private TicketRepository tickets;
    private CustomerRepository customers;
    private UserPrincipal otherSalesActor;

    @BeforeEach
    void wirePartyService() {
        tickets = new TicketRepository(jdbc);
        customers = new CustomerRepository(jdbc);
        partyService = transactional(new DealPartyService(new DealPartyRepository(jdbc), tickets, customers,
            new ContactRepository(jdbc), quotationService, ticketService));
        EmployeeRepository employees = new EmployeeRepository(jdbc, new EmployeeReferenceRepository(jdbc),
            new EmployeeCodeGenerator(jdbc));
        otherSalesActor = actor(createEmployee(employees, "พนักงานขาย อีกคน", "sales-other-dp@glr.co.th", "SALES",
            "แผนกขาย", null), "sales");
    }

    // ── add-on orders (สั่งเพิ่ม) ───────────────────────────────────────────────────────────

    @Test
    void addOnOrder_numbersFromTheRoot_andLeavesBidSplitLettersAlone() {
        long ticketId = deal(salesActor);
        String code = summary(ticketId).code();
        DealPartyDto partyA = partyService.list(ticketId, salesActor).get(0);

        var first = partyService.createAddOnOrder(ticketId, salesActor);
        var second = partyService.createAddOnOrder(first.ticketId(), salesActor);

        assertThat(first.code()).isEqualTo(code + "-2");
        assertThat(second.code()).as("add-on of an add-on hangs under the root").isEqualTo(code + "-3");
        assertThat(second.parentTicketId()).isEqualTo(ticketId);
        assertThat(summary(ticketId).addOnCount()).isEqualTo(2);
        assertThat(summary(first.ticketId()).addOnCount()).as("an add-on reports its root's count").isEqualTo(2);
        TicketSummaryDto child = summary(second.ticketId());
        assertThat(child.childKind()).isEqualTo("ADD_ON");
        assertThat(child.salesStage()).as("starts where the buyer quotation is drafted").isEqualTo(DealStage.QUOTE_BUYER);
        assertThat(eventKinds(second.ticketId())).contains(TicketEventKind.STAGE_CHANGED);
        assertThat(child.parentCode()).isEqualTo(code);
        assertThat(child.customerId()).isEqualTo(summary(ticketId).customerId());
        assertThat(partyService.list(second.ticketId(), salesActor)).singleElement()
            .satisfies(p -> assertThat(p.customerId()).isEqualTo(partyA.customerId()));
        assertThat(eventKinds(second.ticketId())).contains(TicketEventKind.ADD_ON_ORDER_CREATED);
        assertThat(eventKinds(ticketId)).contains(TicketEventKind.ADD_ON_ORDER_CREATED);

        // A bid split after the add-ons still takes the first letter, and is a BID_SPLIT.
        CustomerDto contractorB = contractor("บจก.ผู้รับเหมา แยกหลังสั่งเพิ่ม");
        DealPartyDto partyB = partyService.add(ticketId, new AddPartyRequest(contractorB.id(), "BUYER", null), salesActor);
        approved(ticketId, draft().withRecipientType("BUYER"), salesActor);
        approved(ticketId, draft().withPartyId(partyB.id()), salesActor);
        BidOutcomeResult result = partyService.recordBidOutcome(ticketId,
            new BidOutcomeRequest(List.of(partyA.id(), partyB.id()), partyA.id(), "NOT_AWARDED", null), salesActor);
        TicketSummaryDto split = summary(result.childTicketIds().get(0));
        assertThat(split.code()).isEqualTo(code + "-A");
        assertThat(split.childKind()).isEqualTo("BID_SPLIT");

        // An add-on whose root was hard-deleted (parent_ticket_id SET NULL) is its own root, not a 500.
        jdbc.update("UPDATE sales.ticket SET parent_ticket_id = NULL WHERE ticket_id = :id", Map.of("id", first.ticketId()));
        assertThat(partyService.createAddOnOrder(first.ticketId(), salesActor).code()).isEqualTo(code + "-2-2");
    }

    @Test
    void addOnOrder_isForOwnersAndGrantHoldersOnly_andOnlyOnActiveDeals() {
        long ticketId = deal(salesActor);
        refusal(() -> partyService.createAddOnOrder(ticketId, otherSalesActor), HttpStatus.FORBIDDEN);
        refusal(() -> partyService.createAddOnOrder(ticketId, actor(otherSalesActor.id(), "account")), HttpStatus.FORBIDDEN);
        refusal(() -> partyService.createAddOnOrder(ticketId, salesManagerActor), HttpStatus.FORBIDDEN);
        refusal(() -> partyService.createAddOnOrder(-1L, salesActor), HttpStatus.NOT_FOUND);
        jdbc.update("UPDATE sales.ticket SET lifecycle = 'CANCELLED' WHERE ticket_id = :id", Map.of("id", ticketId));
        refusal(() -> partyService.createAddOnOrder(ticketId, salesActor), HttpStatus.CONFLICT);
    }

    /** A price asked after the order is confirmed lands in a new add-on order; the confirmed order is untouched. */
    @Test
    void priceRequestAfterTheOrder_opensOneAddOnOrder_andLeavesNoneBehindWhenRefused() {
        var addOnRequests = transactional(new th.co.glr.hr.dealparty.AddOnPricingRequestService(partyService,
            pricingRequestService, tickets));
        long ticketId = deal(salesActor);
        var item = new PricingRequestRequests.PricingRequestItemRequest(
            null, null, null, "แบรนด์ตัวอย่าง", "รุ่นสั่งเพิ่ม", "กระเบื้องสั่งเพิ่ม", "ขาว", "ด้าน", "60x60", "โรงงานตัวอย่าง",
            null, null, null, null, QuantityType.CONFIRMED, null, null, null,
            null, new BigDecimal("10"), new BigDecimal("0.36"), WastageCalculator.QUANTITY_MODE_PIECES,
            null, 40, WastageCalculator.WASTAGE_MODE_NONE, null, 4, null, false, "อิตาลี", 30, 45, null, null, null);
        var request = new PricingRequestRequests.CreatePricingRequestRequest("BUYER", null, "ผู้ซื้อ สั่งเพิ่ม",
            LocalDate.now().plusDays(14), null, "THB", null, UUID.randomUUID().toString(), List.of(item));
        // Before the order is confirmed the job takes the request itself.
        refusal(() -> addOnRequests.create(ticketId, request, salesActor), HttpStatus.CONFLICT);
        refusal(() -> addOnRequests.create(ticketId, request, otherSalesActor), HttpStatus.FORBIDDEN);
        refusal(() -> addOnRequests.create(ticketId, request, otherSalesActor), HttpStatus.FORBIDDEN);

        var quotation = approved(ticketId, draft().withRecipientType("BUYER"), salesActor);
        quotationService.confirmOrderFromDirectQuotation(quotation.id(), salesActor);
        refusal(() -> pricingRequestService.createDraft(ticketId, request, salesActor), HttpStatus.CONFLICT);
        refusal(() -> addOnRequests.create(ticketId, request, otherSalesActor), HttpStatus.FORBIDDEN);
        assertThat(summary(ticketId).addOnCount()).as("a refused request opens no order").isZero();

        var created = addOnRequests.create(ticketId, request, salesActor);
        TicketSummaryDto addOn = summary(created.summary().ticketId());
        assertThat(addOn.parentTicketId()).isEqualTo(ticketId);
        assertThat(addOn.childKind()).isEqualTo("ADD_ON");
        assertThat(addOn.paymentStatus()).isNull();
        assertThat(created.summary().status()).isEqualTo("DRAFT");
        assertThat(addOnRequests.create(ticketId, request, salesActor).summary().id())
            .as("a retry returns the same request").isEqualTo(created.summary().id());
        assertThat(summary(ticketId).addOnCount()).isEqualTo(1);
        assertThat(pricingRequestService.submit(created.summary().id(), salesActor).summary().status()).isEqualTo("SUBMITTED");
        assertThat(summary(ticketId).paymentStatus()).as("the confirmed order is untouched").isNotNull();

        // A finished job can still ask; a cancelled one cannot.
        jdbc.update("UPDATE sales.ticket SET lifecycle = 'COMPLETED' WHERE ticket_id = :id", Map.of("id", ticketId));
        var second = new PricingRequestRequests.CreatePricingRequestRequest("BUYER", null, "ผู้ซื้อ สั่งเพิ่ม",
            LocalDate.now().plusDays(14), null, "THB", null, UUID.randomUUID().toString(), List.of(item));
        assertThat(summary(addOnRequests.create(ticketId, second, salesActor).summary().ticketId()).code())
            .endsWith("-3");
        refusal(() -> partyService.createAddOnOrder(ticketId, salesActor), HttpStatus.CONFLICT);
        jdbc.update("UPDATE sales.ticket SET lifecycle = 'CANCELLED' WHERE ticket_id = :id", Map.of("id", ticketId));
        var third = new PricingRequestRequests.CreatePricingRequestRequest("BUYER", null, "ผู้ซื้อ สั่งเพิ่ม",
            LocalDate.now().plusDays(14), null, "THB", null, UUID.randomUUID().toString(), List.of(item));
        refusal(() -> addOnRequests.create(ticketId, third, salesActor), HttpStatus.CONFLICT);
    }

    /** v2.3.0 read-all grant: a flagged rep who does not own the deal lists its parties and still cannot add one. */
    @Test
    void readAllHolderListsPartiesButChangesNone() {
        long ticketId = deal(salesActor);
        refusal(() -> partyService.list(ticketId, otherSalesActor), HttpStatus.FORBIDDEN);
        jdbc.update("INSERT INTO hr.employee_grant (employee_id, capability) SELECT employee_id, 'READ_ALL_SALES' FROM hr.employee WHERE employee_id = :id ON CONFLICT (employee_id, capability) WHERE revoked_at IS NULL DO NOTHING", Map.of("id", otherSalesActor.id()));
        assertThat(partyService.list(ticketId, otherSalesActor)).isNotEmpty();
        refusal(() -> partyService.add(ticketId, new AddPartyRequest(1L, "BUYER", null), otherSalesActor), HttpStatus.FORBIDDEN);
    }

    @Test
    void orders_totalsSumTheLiveOrders_skipUnreadableSiblings_andImportGetsNoMoney() {
        long rootId = deal(salesActor);
        approved(rootId, draft(), salesActor);
        var live = partyService.createAddOnOrder(rootId, salesActor);
        var cancelled = partyService.createAddOnOrder(rootId, salesActor);
        approved(live.ticketId(), draft(), salesActor);
        approved(cancelled.ticketId(), draft(), salesActor);
        jdbc.update("UPDATE sales.ticket SET lifecycle = 'CANCELLED' WHERE ticket_id = :id", Map.of("id", cancelled.ticketId()));

        var chain = partyService.orders(live.ticketId(), salesActor);
        assertThat(chain.rootTicketId()).isEqualTo(rootId);
        assertThat(chain.orders()).extracting(o -> o.orderNo()).containsExactly(1, 2, 3);
        assertThat(chain.orders().get(0).displayCode()).isEqualTo(chain.rootCode() + "-1");
        assertThat(chain.orders().get(1).displayCode()).isEqualTo(live.code());
        assertThat(chain.orders().get(0).valueExVat()).isPositive();
        // The cancelled add-on stays listed with its value but is not in the totals: two live orders of equal value.
        assertThat(chain.orders().get(2).lifecycle()).isEqualTo("CANCELLED");
        assertThat(chain.orders().get(2).valueExVat()).isPositive();
        assertThat(chain.totals().valueExVat())
            .isEqualByComparingTo(chain.orders().get(0).valueExVat().add(chain.orders().get(1).valueExVat()));

        // A rep who owns only the root does not see a sibling someone else owns (it is skipped, not a 403).
        jdbc.update("UPDATE sales.ticket SET created_by = :o, keyed_by = :o WHERE ticket_id = :id",
            Map.of("o", otherSalesActor.id(), "id", live.ticketId()));
        assertThat(partyService.orders(rootId, salesActor).orders()).extracting(o -> o.ticketId())
            .containsExactly(rootId, cancelled.ticketId());
        refusal(() -> partyService.orders(live.ticketId(), salesActor), HttpStatus.FORBIDDEN);

        // import reads the chain (inside its scope) but never a price.
        jdbc.update("UPDATE sales.ticket SET sales_stage = :s WHERE ticket_id = :id",
            Map.of("s", DealStage.ORDER_RECEIVED, "id", rootId));
        var forImport = partyService.orders(rootId, actor(otherSalesActor.id(), "import"));
        assertThat(forImport.orders()).extracting(o -> o.ticketId()).contains(rootId);
        assertThat(forImport.orders()).allSatisfy(o -> {
            assertThat(o.valueExVat()).isNull();
            assertThat(o.received()).isNull();
            assertThat(o.outstanding()).isNull();
        });
        assertThat(forImport.totals().valueExVat()).isNull();
    }

    // ── undo a bid result (spec 0005) ────────────────────────────────────────────────────────

    private record Bid(long deal, long partyA, long partyB, long partyC, long child, List<Map<String, Object>> before) {}

    /** A (primary) and B (split) win, C (still negotiating) loses. */
    private Bid recordedBid() {
        long deal = deal(salesActor);
        long a = partyService.list(deal, salesActor).get(0).id();
        long b = partyService.add(deal, new AddPartyRequest(contractor("บจก.ผู้รับเหมา บี").id(), "BUYER", null), salesActor).id();
        long c = partyService.add(deal, new AddPartyRequest(contractor("บจก.ผู้รับเหมา ซี").id(), "BUYER", null), salesActor).id();
        approved(deal, draft().withRecipientType("BUYER"), salesActor);
        approved(deal, draft().withPartyId(b), salesActor);
        approved(deal, draft().withPartyId(c), salesActor);
        jdbc.update("UPDATE sales.deal_party SET status = 'NEGOTIATING' WHERE party_id = :id", Map.of("id", c));
        var before = dealState(deal);
        BidOutcomeResult result = partyService.recordBidOutcome(deal,
            new BidOutcomeRequest(List.of(a, b), a, "NOT_AWARDED", "PRICE"), salesActor);
        return new Bid(deal, a, b, c, result.childTicketIds().get(0), before);
    }

    private List<Map<String, Object>> dealState(long deal) {
        var rows = new java.util.ArrayList<>(jdbc.queryForList("""
            SELECT status, payment_status, sales_stage, lifecycle, customer_id, customer_name, contact_id, title,
                   (SELECT COUNT(*) FROM sales.ticket_item i WHERE i.ticket_id = t.ticket_id) AS items
              FROM sales.ticket t WHERE ticket_id = :id
            """, Map.of("id", deal)));
        rows.addAll(jdbc.queryForList("SELECT party_id, status, not_awarded_reason, is_headline, split_ticket_id"
            + " FROM sales.deal_party WHERE ticket_id = :id ORDER BY party_id", Map.of("id", deal)));
        rows.addAll(jdbc.queryForList("SELECT quotation_id, party_id, doc_status FROM sales.quotation"
            + " WHERE ticket_id = :id ORDER BY quotation_id", Map.of("id", deal)));
        return rows;
    }

    @Test
    void undoBidOutcome_putsEverythingBack_cancelsTheChild_andASecondPressWritesNothing() {
        Bid bid = recordedBid();
        long outcome = partyService.bidUndoState(summary(bid.deal()), salesActor).outcomeId();
        assertThat(partyService.bidUndoState(summary(bid.deal()), otherSalesActor)).isNull();
        refusal(() -> partyService.undoBidOutcome(bid.deal(), null, outcome, otherSalesActor), HttpStatus.FORBIDDEN);
        refusal(() -> partyService.undoBidOutcome(bid.deal(), null, outcome - 1, salesActor), HttpStatus.CONFLICT);

        partyService.undoBidOutcome(bid.deal(), "เลือกผิดราย", outcome, salesActor);

        assertThat(dealState(bid.deal())).isEqualTo(bid.before());
        TicketSummaryDto child = summary(bid.child());
        assertThat(child.lifecycle()).isEqualTo("CANCELLED");
        assertThat(child.status()).isEqualTo("cancelled");
        assertThat(eventKinds(bid.deal())).containsOnlyOnce(TicketEventKind.BID_OUTCOME_UNDONE);

        var events = eventKinds(bid.deal());
        partyService.undoBidOutcome(bid.deal(), null, outcome, salesActor);
        partyService.undoBidOutcome(bid.deal(), null, null, salesActor);
        assertThat(eventKinds(bid.deal())).isEqualTo(events);

        // As if it never happened: the same result records again, on the next letter.
        BidOutcomeResult again = partyService.recordBidOutcome(bid.deal(),
            new BidOutcomeRequest(List.of(bid.partyA(), bid.partyB()), bid.partyA(), null, null), salesActor);
        assertThat(summary(again.childTicketIds().get(0)).code()).isEqualTo(summary(bid.deal()).code() + "-B");
    }

    @Test
    void undoBidOutcome_isRefusedWhenTheChildHasAnIssuedNotice_andWritesNothing() {
        Bid bid = recordedBid();
        jdbc.update("""
            INSERT INTO sales.deposit_notice (ticket_id, version, status, customer_name, deposit_percent,
                subtotal, deposit_amount, vat_percent, vat_amount, total_payable)
            VALUES (:id, 1, 'ISSUED', 'x', 0.3, 100000.00, 30000.00, 0.07, 2100.00, 32100.00)
            """, Map.of("id", bid.child()));
        // As a real issue does.
        jdbc.update("UPDATE sales.ticket SET payment_status = 'DEPOSIT_NOTICE_ISSUED' WHERE ticket_id = :id", Map.of("id", bid.child()));
        var parent = dealState(bid.deal());
        var child = dealState(bid.child());

        assertThat(partyService.bidUndoState(summary(bid.deal()), salesActor).refusal())
            .contains(summary(bid.child()).code()).contains("ใบแจ้งรับมัดจำ");
        refusal(() -> partyService.undoBidOutcome(bid.deal(), null, null, salesActor), HttpStatus.CONFLICT);

        assertThat(dealState(bid.deal())).isEqualTo(parent);
        assertThat(dealState(bid.child())).isEqualTo(child);

        // An add-on order on the child blocks it too.
        jdbc.update("DELETE FROM sales.deposit_notice WHERE ticket_id = :id", Map.of("id", bid.child()));
        partyService.createAddOnOrder(bid.child(), salesActor);
        assertThat(partyService.bidUndoState(summary(bid.deal()), salesActor).refusal()).contains("ออเดอร์เพิ่ม");
    }

    @Test
    void undoBidOutcome_checksThePrimaryEvenWhenTheResultDidNotConfirmItsOrder() {
        long deal = deal(salesActor);
        long a = partyService.list(deal, salesActor).get(0).id();
        long b = partyService.add(deal, new AddPartyRequest(contractor("บจก.ผู้รับเหมา บี").id(), "BUYER", null), salesActor).id();
        approved(deal, draft().withRecipientType("BUYER"), salesActor);
        approved(deal, draft().withPartyId(b), salesActor);
        partyService.recordBidOutcome(deal, new BidOutcomeRequest(List.of(a), a, "KEEP_WAITING", null), salesActor);
        // A later winner only splits off; then the primary's own order moves on.
        long child = partyService.recordBidOutcome(deal, new BidOutcomeRequest(List.of(b), null, null, null), salesActor)
            .childTicketIds().get(0);
        jdbc.update("UPDATE sales.ticket SET sales_stage = 'DELIVERED' WHERE ticket_id = :id", Map.of("id", deal));
        var parent = dealState(deal);
        var split = dealState(child);

        refusal(() -> partyService.undoBidOutcome(deal, null, null, salesActor), HttpStatus.CONFLICT);

        assertThat(dealState(deal)).isEqualTo(parent);
        assertThat(dealState(child)).isEqualTo(split);
    }

    @Test
    void undoBidOutcome_rebuildsAResultRecordedWithoutASnapshot() {
        Bid bid = recordedBid();
        jdbc.update("DELETE FROM sales.bid_outcome", Map.of());

        partyService.undoBidOutcome(bid.deal(), null, null, salesActor);

        assertThat(summary(bid.deal()).status()).isEqualTo("draft");
        assertThat(summary(bid.child()).lifecycle()).isEqualTo("CANCELLED");
        // C's NEGOTIATING is not recoverable (accepted): back to QUOTED. The bill-to stays.
        assertThat(partyService.list(bid.deal(), salesActor))
            .extracting(DealPartyDto::status).containsOnly("QUOTED");
        assertThat(partyService.bidUndoState(summary(bid.deal()), salesActor)).isNull();
    }

    // ── undo one split winner (spec 0013) ────────────────────────────────────────────────────

    @Test
    void undoSplitWinner_takesBackOnlyThatChild_andTheWholeUndoSkipsIt() {
        long deal = deal(salesActor);
        long a = partyService.list(deal, salesActor).get(0).id();
        long b = partyService.add(deal, new AddPartyRequest(contractor("บจก.ผู้รับเหมา บี").id(), "BUYER", null), salesActor).id();
        long c = partyService.add(deal, new AddPartyRequest(contractor("บจก.ผู้รับเหมา ซี").id(), "BUYER", null), salesActor).id();
        approved(deal, draft().withRecipientType("BUYER"), salesActor);
        approved(deal, draft().withPartyId(b), salesActor);
        approved(deal, draft().withPartyId(c), salesActor);
        var before = dealState(deal);
        var children = partyService.recordBidOutcome(deal,
            new BidOutcomeRequest(List.of(a, b, c), a, null, null), salesActor).childTicketIds();
        long childB = children.get(0);
        long childC = children.get(1);
        var kept = dealState(childC);
        var mainRow = dealState(deal).get(0);

        refusal(() -> partyService.undoSplitWinner(childB, null, otherSalesActor), HttpStatus.FORBIDDEN);
        assertThat(partyService.winnerUndoState(summary(childB), otherSalesActor)).isNull();
        assertThat(partyService.winnerUndoState(summary(deal), salesActor)).isNull();

        // An issued deposit notice on the child refuses and writes nothing.
        jdbc.update("UPDATE sales.ticket SET payment_status = 'DEPOSIT_NOTICE_ISSUED' WHERE ticket_id = :id", Map.of("id", childB));
        var blocked = dealState(childB);
        assertThat(partyService.winnerUndoState(summary(childB), salesActor).refusal()).contains(summary(childB).code());
        refusal(() -> partyService.undoSplitWinner(childB, null, salesActor), HttpStatus.CONFLICT);
        assertThat(dealState(childB)).isEqualTo(blocked);
        jdbc.update("UPDATE sales.ticket SET payment_status = 'CUSTOMER_CONFIRMED' WHERE ticket_id = :id", Map.of("id", childB));

        partyService.undoSplitWinner(childB, "เลือกผิดใบ", salesActor);

        assertThat(summary(childB).lifecycle()).isEqualTo("CANCELLED");
        assertThat(summary(childB).status()).isEqualTo("cancelled");
        assertThat(partyService.list(deal, salesActor)).filteredOn(p -> p.id() == b)
            .singleElement().satisfies(p -> assertThat(p.status()).isEqualTo("QUOTED"));
        assertThat(dealState(childC)).isEqualTo(kept);
        assertThat(dealState(deal).get(0)).isEqualTo(mainRow);
        assertThat(eventKinds(deal)).containsOnlyOnce(TicketEventKind.BID_WINNER_UNDONE);
        assertThat(partyService.winnerUndoState(summary(childB), salesActor)).isNull();
        var events = eventKinds(deal);
        partyService.undoSplitWinner(childB, null, salesActor);
        assertThat(eventKinds(deal)).isEqualTo(events);

        // A result recorded before V257 has no row: refused, pointing at the whole undo.
        jdbc.update("UPDATE sales.bid_outcome_party SET child_ticket_id = NULL WHERE child_ticket_id = :id", Map.of("id", childC));
        assertThat(partyService.winnerUndoState(summary(childC), salesActor).refusal()).contains("ยกเลิกผลประมูล");
        refusal(() -> partyService.undoSplitWinner(childC, null, salesActor), HttpStatus.CONFLICT);
        jdbc.update("UPDATE sales.bid_outcome_party SET child_ticket_id = :id WHERE party_id = :p", Map.of("id", childC, "p", c));

        partyService.undoBidOutcome(deal, null, null, salesActor);
        assertThat(dealState(deal)).isEqualTo(before);
        assertThat(summary(childC).lifecycle()).isEqualTo("CANCELLED");
        assertThat(eventKinds(childB)).containsOnlyOnce(TicketEventKind.CANCELLED);
    }

    @Test
    void undoSplitWinner_ofTheOnlyRowMarksTheResultUndone() {
        long deal = deal(salesActor);
        long a = partyService.list(deal, salesActor).get(0).id();
        long b = partyService.add(deal, new AddPartyRequest(contractor("บจก.ผู้รับเหมา บี").id(), "BUYER", null), salesActor).id();
        approved(deal, draft().withRecipientType("BUYER"), salesActor);
        approved(deal, draft().withPartyId(b), salesActor);
        partyService.recordBidOutcome(deal, new BidOutcomeRequest(List.of(a), a, "KEEP_WAITING", null), salesActor);
        long first = partyService.bidUndoState(summary(deal), salesActor).outcomeId();
        long child = partyService.recordBidOutcome(deal, new BidOutcomeRequest(List.of(b), null, null, null), salesActor)
            .childTicketIds().get(0);

        partyService.undoSplitWinner(child, null, salesActor);

        assertThat(partyService.bidUndoState(summary(deal), salesActor).outcomeId()).isEqualTo(first);
        // Without an id this is a new request, not a retry: the earlier result is taken back.
        partyService.undoBidOutcome(deal, null, null, salesActor);
        assertThat(partyService.bidUndoState(summary(deal), salesActor)).isNull();
    }

    // ── access ───────────────────────────────────────────────────────────────────────────────

    @Test
    void access_nonOwnerSalesIsRefused_salesManagerIsNot() {
        long ticketId = deal(salesActor);
        CustomerDto contractorB = contractor("บจก.ผู้รับเหมา สิทธิ์");
        refusal(() -> partyService.list(ticketId, otherSalesActor), HttpStatus.FORBIDDEN);
        refusal(() -> partyService.add(ticketId, new AddPartyRequest(contractorB.id(), "BUYER", null), otherSalesActor),
            HttpStatus.FORBIDDEN);
        refusal(() -> partyService.recordBidOutcome(ticketId,
            new BidOutcomeRequest(List.of(1L), null, null, null), otherSalesActor), HttpStatus.FORBIDDEN);
        refusal(() -> partyService.list(ticketId, actor(otherSalesActor.id(), "account")), HttpStatus.FORBIDDEN);
        assertThat(partyService.add(ticketId, new AddPartyRequest(contractorB.id(), "BUYER", null), salesManagerActor)
            .customerName()).isEqualTo(contractorB.name());
        assertThat(partyService.list(ticketId, salesManagerActor)).hasSize(2);
    }

    /** #162: confirming from ANY other party's quotation moves the headline and the job's customer to it; the undo puts them back. */
    @ParameterizedTest
    @ValueSource(strings = {"BUYER", "DESIGNER", "OWNER"})
    void confirmOrderFromAnotherPartysQuotation_movesCustomerToThatParty_andUndoPutsItBack(String role) {
        long ticketId = deal(salesActor);
        titleAsCustomer(ticketId);
        CustomerDto winner = contractor("บจก.ผู้ชนะ ตัวอย่าง");
        DealPartyDto party = partyService.add(ticketId, new AddPartyRequest(winner.id(), role, null), salesActor);
        approved(ticketId, draft().withRecipientType("BUYER"), salesActor);
        var quotation = approved(ticketId, draft().withPartyId(party.id()), salesActor);
        var before = heading(ticketId);

        quotationService.confirmOrderFromDirectQuotation(quotation.id(), salesActor);

        assertThat(heading(ticketId)).containsEntry("customer_id", winner.id()).containsEntry("customer_name", winner.name())
            .containsEntry("title", winner.name()).containsEntry("headline", party.id()).containsEntry("contact_id", null);
        assertThat(eventMessages(ticketId)).anyMatch(m -> m.startsWith("เปลี่ยนลูกค้าของงานจาก") && m.contains(winner.name()));

        quotationService.undoOrderConfirmation(quotation.id(), null, null, salesActor);

        assertThat(heading(ticketId)).isEqualTo(before);
        assertThat(eventMessages(ticketId)).anyMatch(m -> m.contains("คืนลูกค้าของงานเป็น " + before.get("customer_name")));

        // A confirmation made before the record existed has nothing to put back: the customer stays.
        quotationService.confirmOrderFromDirectQuotation(quotation.id(), salesActor);
        jdbc.update("DELETE FROM sales.ticket_event WHERE ticket_id = :id AND item_snapshot IS NOT NULL AND kind = 'EDITED'",
            Map.of("id", ticketId));
        quotationService.undoOrderConfirmation(quotation.id(), null, null, salesActor);
        assertThat(heading(ticketId)).containsEntry("customer_id", winner.id());
    }

    /** The stored customer name is optional on the API: confirm and undo still name the old customer from the master. */
    @Test
    void confirmAndUndo_onAJobWithNoStoredCustomerName_useTheCustomersName() {
        long ticketId = deal(salesActor);
        titleAsCustomer(ticketId);
        String oldName = (String) heading(ticketId).get("title");
        jdbc.update("UPDATE sales.ticket SET customer_name = NULL WHERE ticket_id = :id", Map.of("id", ticketId));
        CustomerDto owner = contractor("บจก.เจ้าของ ตัวอย่าง");
        DealPartyDto party = partyService.add(ticketId, new AddPartyRequest(owner.id(), "OWNER", null), salesActor);
        var quotation = approved(ticketId, draft().withPartyId(party.id()), salesActor);
        var before = heading(ticketId);

        quotationService.confirmOrderFromDirectQuotation(quotation.id(), salesActor);
        assertThat(heading(ticketId)).containsEntry("customer_name", owner.name()).containsEntry("title", owner.name());
        assertThat(eventMessages(ticketId)).anyMatch(m -> m.startsWith("เปลี่ยนลูกค้าของงานจาก " + oldName));

        quotationService.undoOrderConfirmation(quotation.id(), null, null, salesActor);
        assertThat(heading(ticketId)).isEqualTo(before);
        assertThat(eventMessages(ticketId)).anyMatch(m -> m.contains("คืนลูกค้าของงานเป็น " + oldName));
    }

    /** A designer's confirmed order makes them the bill-to: a later bid result splits off, it never takes the job over. */
    @Test
    void bidOutcomeAfterADesignersConfirmedOrder_splitsTheBuyerOff() {
        long ticketId = deal(salesActor);
        long buyer = partyService.list(ticketId, salesActor).get(0).id();
        CustomerDto designer = contractor("บจก.ผู้ออกแบบ ตัวอย่าง");
        DealPartyDto party = partyService.add(ticketId, new AddPartyRequest(designer.id(), "DESIGNER", null), salesActor);
        approved(ticketId, draft().withRecipientType("BUYER"), salesActor);
        var quotation = approved(ticketId, draft().withPartyId(party.id()), salesActor);
        quotationService.confirmOrderFromDirectQuotation(quotation.id(), salesActor);
        // The buyer's quotation is still approved after that confirmation, so the bid result can name them.
        var result = partyService.recordBidOutcome(ticketId,
            new BidOutcomeRequest(List.of(buyer), buyer, null, null), salesActor);

        assertThat(result.childTicketIds()).hasSize(1);
        assertThat(summary(ticketId).customerId()).isEqualTo(designer.id());
    }

    /** The bid result follows the same title rule, and its undo restores the title. */
    @Test
    void bidOutcome_movesATitleThatIsTheCustomersName_keepsAnyOther_andUndoRestoresIt() {
        long deal = deal(salesActor);
        titleAsCustomer(deal);
        CustomerDto contractorB = contractor("บจก.ผู้รับเหมา บี");
        long b = partyService.add(deal, new AddPartyRequest(contractorB.id(), "BUYER", null), salesActor).id();
        approved(deal, draft().withPartyId(b), salesActor);
        var before = heading(deal);
        BidOutcomeRequest bWins = new BidOutcomeRequest(List.of(b), b, null, null);

        partyService.recordBidOutcome(deal, bWins, salesActor);
        assertThat(heading(deal)).containsEntry("title", contractorB.name());
        partyService.undoBidOutcome(deal, null, null, salesActor);
        assertThat(heading(deal)).isEqualTo(before);

        jdbc.update("UPDATE sales.ticket SET title = 'ชื่องานที่ตั้งเอง' WHERE ticket_id = :id", Map.of("id", deal));
        partyService.recordBidOutcome(deal, bWins, salesActor);
        assertThat(heading(deal)).containsEntry("title", "ชื่องานที่ตั้งเอง").containsEntry("customer_id", contractorB.id());
    }

    // ── helpers ──────────────────────────────────────────────────────────────────────────────

    private CustomerDto contractor(String name) {
        return customers.create(name, null, "99 ถนนผู้รับเหมา", "สนญ.", "02-999-0000");
    }

    private TicketSummaryDto summary(long ticketId) {
        return tickets.findSummaryById(ticketId).orElseThrow();
    }

    private void titleAsCustomer(long ticketId) {
        jdbc.update("UPDATE sales.ticket SET title = customer_name WHERE ticket_id = :id", Map.of("id", ticketId));
    }

    private Map<String, Object> heading(long ticketId) {
        return jdbc.queryForMap("""
            SELECT customer_id, customer_name, contact_id, title,
                   (SELECT p.party_id FROM sales.deal_party p WHERE p.ticket_id = t.ticket_id AND p.is_headline) AS headline
              FROM sales.ticket t WHERE ticket_id = :id
            """, Map.of("id", ticketId));
    }

    private List<String> eventMessages(long ticketId) {
        return jdbc.queryForList("SELECT message FROM sales.ticket_event WHERE ticket_id = :id AND message IS NOT NULL",
            Map.of("id", ticketId), String.class);
    }

    private List<String> eventKinds(long ticketId) {
        return jdbc.query("SELECT kind FROM sales.ticket_event WHERE ticket_id = :id ORDER BY event_id",
            Map.of("id", ticketId), (rs, n) -> rs.getString("kind"));
    }
}
