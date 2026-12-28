package th.co.glr.hr.dealparty;

import java.math.BigDecimal;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.support.GeneratedKeyHolder;
import org.springframework.stereotype.Repository;
import th.co.glr.hr.dealparty.DealPartyDtos.DealPartyDto;
import th.co.glr.hr.dealparty.DealPartyDtos.OpenDealDto;
import th.co.glr.hr.dealparty.DealPartyDtos.OpenDealPartyDto;
import th.co.glr.hr.dealquotation.WastageCalculator;
import th.co.glr.hr.ticket.TicketRepository;

/** {@code sales.deal_party} (V204) plus the few ticket writes a bid outcome needs. Plain JDBC, like its neighbours. */
@Repository
public class DealPartyRepository {
    /** The round an order's summary shows: the EARLIEST unfinished round (an older round still awaiting its invoice is
     * never hidden by a newer one), else the latest finished one. */
    private static final String SHOWN_ROUND_ORDER =
        "(r.status = 'INVOICED'), (CASE WHEN r.status = 'INVOICED' THEN -r.round_no ELSE r.round_no END)";

    private final NamedParameterJdbcTemplate jdbc;

    public DealPartyRepository(NamedParameterJdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /**
     * One row per party with the customer/contact names and the party's LATEST live quotation (DEAL_DIRECT or
     * PRICING_REQUEST, not SUPERSEDED/CANCELLED) read alongside, so the deal page lists each ผู้รับเหมา with its
     * document and amount in one round trip. Roles order DESIGNER, OWNER, BUYER; within a role, creation order.
     */
    private static final String SELECT = """
        SELECT p.party_id, p.ticket_id, p.customer_id, c.name AS customer_name,
               p.contact_id, NULLIF(TRIM(CONCAT_WS(' ', ct.first_name, ct.last_name)), '') AS contact_name, ct.phone AS contact_phone, ct.position AS contact_position,
               p.role, p.status, p.not_awarded_reason, p.is_headline, p.split_ticket_id, st.code AS split_ticket_code,
               lq.quotation_id AS latest_quotation_id, lq.number AS latest_quotation_number,
               lq.doc_status AS latest_quotation_status, lq.total_amount AS latest_subtotal,
               lq.document_language AS latest_language,
               p.added_by, p.created_at, p.updated_at
          FROM sales.deal_party p
          JOIN customers.customer c ON c.customer_id = p.customer_id
          LEFT JOIN customers.contact ct ON ct.contact_id = p.contact_id
          LEFT JOIN sales.ticket st ON st.ticket_id = p.split_ticket_id
          LEFT JOIN LATERAL (
               SELECT quotation_id, number, doc_status, total_amount, document_language
                 FROM sales.quotation q
                WHERE q.party_id = p.party_id
                  AND q.doc_status NOT IN ('SUPERSEDED', 'CANCELLED')
                ORDER BY q.quotation_id DESC
                LIMIT 1) lq ON TRUE
        """;

    private static final String ORDER = """
         ORDER BY CASE p.role WHEN 'DESIGNER' THEN 0 WHEN 'OWNER' THEN 1 ELSE 2 END, p.party_id
        """;

    public List<DealPartyDto> findByTicket(long ticketId) {
        return jdbc.query(SELECT + " WHERE p.ticket_id = :ticketId " + ORDER,
            Map.of("ticketId", ticketId), (rs, n) -> map(rs));
    }

    public Optional<DealPartyDto> findById(long partyId) {
        return jdbc.query(SELECT + " WHERE p.party_id = :id ", Map.of("id", partyId), (rs, n) -> map(rs))
            .stream().findFirst();
    }

    public Optional<DealPartyDto> findByTicketCustomerRole(long ticketId, long customerId, String role) {
        return jdbc.query(SELECT + " WHERE p.ticket_id = :ticketId AND p.customer_id = :customerId AND p.role = :role ",
            Map.of("ticketId", ticketId, "customerId", customerId, "role", role), (rs, n) -> map(rs))
            .stream().findFirst();
    }

    public long insert(long ticketId, long customerId, Long contactId, String role, String status, boolean headline,
                       Long addedBy) {
        GeneratedKeyHolder keys = new GeneratedKeyHolder();
        jdbc.update("""
            INSERT INTO sales.deal_party (ticket_id, customer_id, contact_id, role, status, is_headline, added_by)
            VALUES (:ticketId, :customerId, :contactId, :role, :status, :headline, :addedBy)
            """,
            new MapSqlParameterSource()
                .addValue("ticketId", ticketId).addValue("customerId", customerId).addValue("contactId", contactId)
                .addValue("role", role).addValue("status", status).addValue("headline", headline)
                .addValue("addedBy", addedBy),
            keys, new String[]{"party_id"});
        return keys.getKey().longValue();
    }

    public int updateStatus(long partyId, String status) {
        return jdbc.update("""
            UPDATE sales.deal_party SET status = :status, not_awarded_reason = NULL, updated_at = now()
             WHERE party_id = :id
            """, Map.of("id", partyId, "status", status));
    }

    public int markNotAwarded(long partyId, String reason) {
        return jdbc.update("""
            UPDATE sales.deal_party SET status = 'NOT_AWARDED', not_awarded_reason = :reason, is_headline = FALSE,
                   updated_at = now()
             WHERE party_id = :id
            """, Map.of("id", partyId, "reason", reason));
    }

    public int markAwarded(long partyId) {
        return jdbc.update("""
            UPDATE sales.deal_party SET status = 'AWARDED', not_awarded_reason = NULL, updated_at = now()
             WHERE party_id = :id
            """, Map.of("id", partyId));
    }

    public int markAwardedSplit(long partyId, long splitTicketId) {
        return jdbc.update("""
            UPDATE sales.deal_party SET status = 'AWARDED_SPLIT', split_ticket_id = :split, is_headline = FALSE,
                   not_awarded_reason = NULL, updated_at = now()
             WHERE party_id = :id
            """, Map.of("id", partyId, "split", splitTicketId));
    }

    public int updateContact(long partyId, Long contactId) {
        return jdbc.update("UPDATE sales.deal_party SET contact_id = :contactId, updated_at = now() WHERE party_id = :id",
            new MapSqlParameterSource().addValue("id", partyId).addValue("contactId", contactId));
    }

    /** Exactly one headline per deal (partial unique index): clear the others first, in the same statement batch. */
    public void setHeadline(long ticketId, long partyId) {
        jdbc.update("UPDATE sales.deal_party SET is_headline = FALSE, updated_at = now() WHERE ticket_id = :ticketId AND is_headline",
            Map.of("ticketId", ticketId));
        jdbc.update("UPDATE sales.deal_party SET is_headline = TRUE, updated_at = now() WHERE party_id = :id AND ticket_id = :ticketId",
            Map.of("id", partyId, "ticketId", ticketId));
    }

    public int delete(long partyId) {
        return jdbc.update("DELETE FROM sales.deal_party WHERE party_id = :id", Map.of("id", partyId));
    }

    public boolean hasAnyQuotation(long partyId) {
        Boolean b = jdbc.queryForObject("SELECT EXISTS(SELECT 1 FROM sales.quotation WHERE party_id = :id)"
                + " OR EXISTS(SELECT 1 FROM sales.pricing_request WHERE party_id = :id)", // V281
            Map.of("id", partyId), Boolean.class);
        return Boolean.TRUE.equals(b);
    }

    /** The party's live offer came from a price request (V281): its order is confirmed on that request, not here. */
    public boolean hasIssuedPricingRequestQuotation(long partyId) {
        return Boolean.TRUE.equals(jdbc.queryForObject("""
            SELECT EXISTS(SELECT 1 FROM sales.quotation
                           WHERE party_id = :id AND origin = 'PRICING_REQUEST' AND doc_status IN ('ISSUED', 'ACCEPTED'))
            """, Map.of("id", partyId), Boolean.class));
    }

    /** The party's newest APPROVED direct quotation, the document a bid outcome confirms the order from. */
    public Optional<Long> findLatestApprovedDirectQuotationId(long partyId) {
        return jdbc.query("""
            SELECT quotation_id FROM sales.quotation
             WHERE party_id = :id AND origin = 'DEAL_DIRECT' AND doc_status = 'APPROVED'
             ORDER BY quotation_id DESC LIMIT 1
            """, Map.of("id", partyId), (rs, n) -> rs.getLong("quotation_id")).stream().findFirst();
    }

    // ── ticket writes a bid outcome needs ───────────────────────────────────────────────────

    /** The winner becomes the deal's bill-to: customer and contact, and the title only when it was the old customer's name
     * (a quotation-first deal is titled after its customer; a title somebody wrote stays). */
    public int setBillTo(long ticketId, long customerId, String customerName, Long contactId) {
        return jdbc.update("""
            UPDATE sales.ticket t
               SET customer_id = :customerId, customer_name = :customerName, contact_id = :contactId,
                   title = CASE WHEN t.title = COALESCE(t.customer_name,
                               (SELECT c.name FROM customers.customer c WHERE c.customer_id = t.customer_id))
                           THEN :customerName ELSE t.title END, updated_at = now()
             WHERE t.ticket_id = :ticketId
            """, new MapSqlParameterSource()
                .addValue("ticketId", ticketId).addValue("customerId", customerId)
                .addValue("customerName", customerName).addValue("contactId", contactId));
    }

    /** Children of one kind ({@code BID_SPLIT} or {@code ADD_ON}); each kind numbers its own suffixes. */
    /** One row of {@link #findOrderChain}: the ticket's own columns plus its three money figures. */
    public record OrderRow(long ticketId, String code, String childKind, String salesStage, String lifecycle,
                           String fulfillmentStatus, BigDecimal valueExVat, BigDecimal received, BigDecimal payable,
                           Integer latestRoundNo, String latestRoundStatus) {}

    /**
     * The root and its ADD_ON children (a BID_SPLIT child is another customer's deal, not an order), root first then
     * by ticket id, with the money figures in the same statement. Value is the answered/issued quotation's pre-VAT
     * figure, falling back to the latest APPROVED DEAL_DIRECT quotation's subtotal while nothing is confirmed.
     */
    public List<OrderRow> findOrderChain(long rootId) {
        return jdbc.query(
            "SELECT t.ticket_id, t.code, t.child_kind, t.sales_stage, t.lifecycle, t.fulfillment_status,"
                + " COALESCE(NULLIF((" + TicketRepository.payableAmountExVatSelect("t.ticket_id") + "), 0),"
                + " (SELECT q.total_amount FROM sales.quotation q WHERE q.ticket_id = t.ticket_id"
                + " AND q.doc_status = 'APPROVED' AND q.origin = 'DEAL_DIRECT'"
                + " ORDER BY q.quotation_id DESC LIMIT 1), 0) AS value_ex_vat,"
                + " (" + TicketRepository.paidAmountSelect("t.ticket_id") + ") AS received,"
                + " (" + TicketRepository.payableAmountSelect("t.ticket_id") + ") AS payable,"
                + " (SELECT r.round_no FROM sales.delivery_request r WHERE r.ticket_id = t.ticket_id"
                + " ORDER BY " + SHOWN_ROUND_ORDER + " LIMIT 1) AS latest_round_no,"
                + " (SELECT r.status FROM sales.delivery_request r WHERE r.ticket_id = t.ticket_id"
                + " ORDER BY " + SHOWN_ROUND_ORDER + " LIMIT 1) AS latest_round_status"
                + " FROM sales.ticket t"
                + " WHERE t.ticket_id = :root OR (t.parent_ticket_id = :root AND t.child_kind = 'ADD_ON')"
                + " ORDER BY (t.ticket_id = :root) DESC, t.ticket_id",
            Map.of("root", rootId),
            (rs, n) -> new OrderRow(rs.getLong("ticket_id"), rs.getString("code"), rs.getString("child_kind"),
                rs.getString("sales_stage"), rs.getString("lifecycle"), rs.getString("fulfillment_status"),
                rs.getBigDecimal("value_ex_vat"), rs.getBigDecimal("received"), rs.getBigDecimal("payable"),
                rs.getObject("latest_round_no", Integer.class), rs.getString("latest_round_status")));
    }

    public int countChildren(long parentTicketId, String childKind) {
        Integer n = jdbc.queryForObject(
            "SELECT COUNT(*) FROM sales.ticket WHERE parent_ticket_id = :p AND child_kind = :k",
            Map.of("p", parentTicketId, "k", childKind), Integer.class);
        return n == null ? 0 : n;
    }

    /**
     * Fork a child deal for a second winner: the parent's project, owner, keyer, channel, policies and tracking
     * copied; the child's bill-to is the winner; {@code quotation_only} TRUE so the confirmation path that follows
     * flips it exactly as it does for a quotation-first deal; {@code parent_ticket_id} links back.
     */
    public long forkChild(long parentTicketId, String code, long customerId, String customerName, Long contactId,
                          long keyedBy) {
        GeneratedKeyHolder keys = new GeneratedKeyHolder();
        jdbc.update("""
            INSERT INTO sales.ticket
                (code, title, status, priority, created_by, keyed_by, customer_name, customer_id, project_id, contact_id,
                 note, entry_channel, next_follow_up_at, quotation_only, parent_ticket_id, child_kind,
                 tender_requirement, deposit_policy, win_probability, designer_name, owner_name)
            SELECT :code, :customerName, 'draft', t.priority, t.created_by, :keyedBy, :customerName, :customerId,
                   t.project_id, :contactId, t.note, t.entry_channel, t.next_follow_up_at, TRUE, t.ticket_id, 'BID_SPLIT',
                   t.tender_requirement, t.deposit_policy, t.win_probability, t.designer_name, t.owner_name
              FROM sales.ticket t
             WHERE t.ticket_id = :parentId
            """, new MapSqlParameterSource()
                .addValue("code", code).addValue("customerName", customerName).addValue("customerId", customerId)
                .addValue("contactId", contactId).addValue("keyedBy", keyedBy).addValue("parentId", parentTicketId),
            keys, new String[]{"ticket_id"});
        return keys.getKey().longValue();
    }

    /**
     * Fork an add-on order (สั่งเพิ่ม) under {@code rootId}: the root's project, customer, contact, owner, keyer's
     * replacement ({@code keyedBy}), channel and policies copied, {@code child_kind} ADD_ON, a fresh draft with the
     * default stage. {@code quotation_only} TRUE like a bid-split child: provenance only, the order confirmation flips it.
     */
    public long forkAddOn(long rootId, String code, long keyedBy) {
        GeneratedKeyHolder keys = new GeneratedKeyHolder();
        jdbc.update("""
            INSERT INTO sales.ticket
                (code, title, status, priority, created_by, keyed_by, customer_name, customer_id, project_id, contact_id,
                 note, entry_channel, next_follow_up_at, quotation_only, parent_ticket_id, child_kind,
                 tender_requirement, deposit_policy, win_probability, designer_name, owner_name)
            SELECT :code, t.title, 'draft', t.priority, t.created_by, :keyedBy, t.customer_name, t.customer_id,
                   t.project_id, t.contact_id, t.note, t.entry_channel, t.next_follow_up_at, TRUE, t.ticket_id, 'ADD_ON',
                   t.tender_requirement, t.deposit_policy, t.win_probability, t.designer_name, t.owner_name
              FROM sales.ticket t
             WHERE t.ticket_id = :rootId
            """, new MapSqlParameterSource()
                .addValue("code", code).addValue("keyedBy", keyedBy).addValue("rootId", rootId),
            keys, new String[]{"ticket_id"});
        return keys.getKey().longValue();
    }

    /** Move a party's documents to its child deal (and to the child's own party row). */
    public int moveQuotations(long fromPartyId, long toTicketId, long toPartyId) {
        return jdbc.update("""
            UPDATE sales.quotation SET ticket_id = :toTicket, party_id = :toParty, updated_at = now()
             WHERE party_id = :fromParty
            """, Map.of("fromParty", fromPartyId, "toTicket", toTicketId, "toParty", toPartyId));
    }

    // ── bid results and their undo (V257) ──────────────────────────────────────────────────

    /** One party a bid result changed, as it was before. {@code childTicketId} is set for a SPLIT_WINNER only. */
    public record OutcomeParty(long partyId, String role, String statusBefore, String reasonBefore, Long childTicketId) {}

    /** The deal's bill-to and headline before a bid result. */
    public record BillTo(Long customerId, String name, Long contactId, String title, Long headlinePartyId) {}

    private static MapSqlParameterSource ids(long ticketId, Long outcomeId) {
        return new MapSqlParameterSource().addValue("t", ticketId).addValue("o", outcomeId);
    }

    public BillTo currentBillTo(long ticketId) {
        return jdbc.queryForObject("""
            SELECT t.customer_id, t.customer_name, t.contact_id, t.title,
                   (SELECT p.party_id FROM sales.deal_party p WHERE p.ticket_id = t.ticket_id AND p.is_headline) AS headline
              FROM sales.ticket t WHERE t.ticket_id = :t
            """, ids(ticketId, null), (rs, n) -> billTo(rs, "customer_id", "customer_name", "contact_id", "title", "headline"));
    }

    private static BillTo billTo(ResultSet rs, String customer, String name, String contact, String title, String headline)
            throws SQLException {
        return new BillTo(nullableLong(rs, customer), rs.getString(name), nullableLong(rs, contact), rs.getString(title),
            nullableLong(rs, headline));
    }

    /** Writes the snapshot of the result whose BID_OUTCOME_RECORDED event was just added (the caller holds the row lock). */
    public void insertOutcome(long ticketId, long actorId, BillTo before, List<OutcomeParty> changed) {
        long outcomeId = findLatestOpenOutcome(ticketId).orElseThrow();
        jdbc.update("""
            INSERT INTO sales.bid_outcome (outcome_id, ticket_id, recorded_by, recorded_at, bill_to_customer_id_before,
                bill_to_name_before, bill_to_contact_id_before, title_before, headline_party_id_before)
            VALUES (:o, :t, :by, now(), :customer, :name, :contact, :title, :headline)
            """, ids(ticketId, outcomeId).addValue("by", actorId).addValue("customer", before.customerId())
                .addValue("name", before.name()).addValue("contact", before.contactId())
                .addValue("title", before.title()).addValue("headline", before.headlinePartyId()));
        for (OutcomeParty p : changed) {
            jdbc.update("""
                INSERT INTO sales.bid_outcome_party (outcome_id, party_id, role, status_before, not_awarded_reason_before,
                    child_ticket_id)
                VALUES (:o, :party, :role, :status, :reason, :child)
                """, ids(ticketId, outcomeId).addValue("party", p.partyId()).addValue("role", p.role())
                    .addValue("status", p.statusBefore()).addValue("reason", p.reasonBefore())
                    .addValue("child", p.childTicketId()));
        }
    }

    /** The newest result on the deal that is not undone, old (no snapshot) ones included. */
    public Optional<Long> findLatestOpenOutcome(long ticketId) {
        return jdbc.query("""
            SELECT e.event_id FROM sales.ticket_event e
              LEFT JOIN sales.bid_outcome o ON o.outcome_id = e.event_id
             WHERE e.ticket_id = :t AND e.kind = 'BID_OUTCOME_RECORDED' AND o.undone_at IS NULL
             ORDER BY e.event_id DESC LIMIT 1
            """, ids(ticketId, null), (rs, n) -> rs.getLong("event_id")).stream().findFirst();
    }

    /** A result recorded after {@code outcomeId} is already undone: a request naming no result is then a retry. */
    public boolean hasUndoneOutcomeAfter(long ticketId, long outcomeId) {
        return Boolean.TRUE.equals(jdbc.queryForObject("""
            SELECT EXISTS(SELECT 1 FROM sales.bid_outcome b WHERE b.ticket_id = :t AND b.undone_at IS NOT NULL AND b.outcome_id > :o
                           -- not one closed winner by winner: that was no whole undo, so nothing is being retried
                           AND (NOT EXISTS(SELECT 1 FROM sales.bid_outcome_party p WHERE p.outcome_id = b.outcome_id)
                                OR EXISTS(SELECT 1 FROM sales.bid_outcome_party p
                                           WHERE p.outcome_id = b.outcome_id AND p.undone_at IS NULL)))
            """, ids(ticketId, outcomeId), Boolean.class));
    }

    /** An add-on order of this deal that is not cancelled. */
    public boolean hasLiveAddOn(long ticketId) {
        return Boolean.TRUE.equals(jdbc.queryForObject("""
            SELECT EXISTS(SELECT 1 FROM sales.ticket WHERE parent_ticket_id = :t AND child_kind = 'ADD_ON'
                           AND lifecycle <> 'CANCELLED')
            """, ids(ticketId, null), Boolean.class));
    }

    /** Whether this result (any result of the deal when {@code outcomeId} is null) is already undone. */
    public boolean isOutcomeUndone(long ticketId, Long outcomeId) {
        return Boolean.TRUE.equals(jdbc.queryForObject("""
            SELECT EXISTS(SELECT 1 FROM sales.bid_outcome WHERE ticket_id = :t AND undone_at IS NOT NULL
                           AND (CAST(:o AS BIGINT) IS NULL OR outcome_id = :o))
            """, ids(ticketId, outcomeId), Boolean.class));
    }

    public Optional<BillTo> findBillToBefore(long outcomeId) {
        return jdbc.query("SELECT * FROM sales.bid_outcome WHERE outcome_id = :o", Map.of("o", outcomeId),
            (rs, n) -> billTo(rs, "bill_to_customer_id_before", "bill_to_name_before", "bill_to_contact_id_before",
                "title_before", "headline_party_id_before")).stream().findFirst();
    }

    /**
     * What the result changed: its snapshot, or for a result recorded before V257 a best-effort rebuild from the rows
     * its transaction wrote (same {@code now()}): split children, the awarded party of the confirmation, and the
     * contractors it marked NOT_AWARDED (back to QUOTED).
     */
    public List<OutcomeParty> findOutcomeParties(long ticketId, long outcomeId) {
        String snapshot = """
            SELECT party_id, role, status_before, not_awarded_reason_before, child_ticket_id
              FROM sales.bid_outcome_party WHERE outcome_id = :o AND undone_at IS NULL ORDER BY child_ticket_id, party_id
            """;
        String rebuilt = """
            WITH ev AS (SELECT created_at FROM sales.ticket_event WHERE event_id = :o)
            SELECT p.party_id, 'SPLIT_WINNER' AS role, 'QUOTED' AS status_before,
                   CAST(NULL AS VARCHAR) AS not_awarded_reason_before, p.split_ticket_id AS child_ticket_id
              FROM sales.deal_party p, ev
             WHERE p.ticket_id = :t AND p.status = 'AWARDED_SPLIT'
               AND EXISTS(SELECT 1 FROM sales.ticket_event c WHERE c.ticket_id = p.split_ticket_id
                           AND c.kind = 'DEAL_SPLIT_FROM_PARENT' AND c.created_at = ev.created_at)
            UNION ALL
            SELECT p.party_id, 'PRIMARY', COALESCE(p.status_before_award, 'QUOTED'), p.not_awarded_reason_before_award, NULL
              FROM sales.ticket_event c
              JOIN ev ON c.created_at = ev.created_at
              JOIN sales.quotation q ON q.quotation_id = c.related_document_id
              JOIN sales.deal_party p ON p.party_id = q.party_id
             WHERE c.ticket_id = :t AND c.kind = 'DEAL_PROMOTED_FROM_QUOTATION' AND p.status = 'AWARDED'
            UNION ALL
            SELECT p.party_id, 'OTHER', 'QUOTED', NULL, NULL
              FROM sales.deal_party p, ev
             WHERE p.ticket_id = :t AND p.status = 'NOT_AWARDED' AND p.updated_at = ev.created_at
             ORDER BY child_ticket_id, party_id
            """;
        boolean recorded = findBillToBefore(outcomeId).isPresent();
        return jdbc.query(recorded ? snapshot : rebuilt, ids(ticketId, outcomeId), (rs, n) -> new OutcomeParty(
            rs.getLong("party_id"), rs.getString("role"), rs.getString("status_before"),
            rs.getString("not_awarded_reason_before"), nullableLong(rs, "child_ticket_id")));
    }

    /** True when the result itself confirmed the primary deal's order (a later winner on an awarded deal does not). */
    public boolean outcomeConfirmedOrder(long ticketId, long outcomeId) {
        return Boolean.TRUE.equals(jdbc.queryForObject("""
            SELECT EXISTS(SELECT 1 FROM sales.ticket_event c
                            JOIN sales.ticket_event e ON e.event_id = :o AND e.created_at = c.created_at
                           WHERE c.ticket_id = :t AND c.kind = 'DEAL_PROMOTED_FROM_QUOTATION')
            """, ids(ticketId, outcomeId), Boolean.class));
    }

    /** The split-winner row that made {@code childTicketId}, while neither it nor its result is undone. */
    public record OpenSplit(long outcomeId, OutcomeParty party) {}

    public Optional<OpenSplit> findOpenSplit(long childTicketId) {
        return jdbc.query("""
            SELECT p.outcome_id, p.party_id, p.role, p.status_before, p.not_awarded_reason_before, p.child_ticket_id
              FROM sales.bid_outcome_party p
              JOIN sales.bid_outcome o ON o.outcome_id = p.outcome_id
             WHERE p.child_ticket_id = :c AND p.undone_at IS NULL AND o.undone_at IS NULL
            """, Map.of("c", childTicketId), (rs, n) -> new OpenSplit(rs.getLong("outcome_id"), new OutcomeParty(
            rs.getLong("party_id"), rs.getString("role"), rs.getString("status_before"),
            rs.getString("not_awarded_reason_before"), nullableLong(rs, "child_ticket_id")))).stream().findFirst();
    }

    /** The party on the main deal still marked as split off into {@code childTicketId}. */
    public Optional<Long> findSplitPartyId(long ticketId, long childTicketId) {
        return jdbc.query("""
            SELECT party_id FROM sales.deal_party
             WHERE ticket_id = :t AND split_ticket_id = :c AND status = 'AWARDED_SPLIT'
            """, Map.of("t", ticketId, "c", childTicketId), (rs, n) -> rs.getLong("party_id")).stream().findFirst();
    }

    public void markOutcomePartyUndone(long outcomeId, long partyId, long actorId, String reason) {
        jdbc.update("""
            UPDATE sales.bid_outcome_party SET undone_at = now(), undone_by = :by, undo_reason = :reason
             WHERE outcome_id = :o AND party_id = :party
            """, new MapSqlParameterSource().addValue("o", outcomeId).addValue("party", partyId)
                .addValue("by", actorId).addValue("reason", reason));
    }

    public void restoreParty(OutcomeParty p) {
        jdbc.update("""
            UPDATE sales.deal_party
               SET status = :status, not_awarded_reason = :reason, split_ticket_id = NULL,
                   status_before_award = NULL, not_awarded_reason_before_award = NULL, updated_at = now()
             WHERE party_id = :id
            """, new MapSqlParameterSource().addValue("id", p.partyId()).addValue("status", p.statusBefore())
                .addValue("reason", p.reasonBefore()));
    }

    public void restoreBillTo(long ticketId, BillTo before) {
        MapSqlParameterSource params = ids(ticketId, null).addValue("customer", before.customerId())
            .addValue("name", before.name()).addValue("contact", before.contactId())
            .addValue("title", before.title()).addValue("headline", before.headlinePartyId());
        jdbc.update("""
            UPDATE sales.ticket SET customer_id = :customer, customer_name = :name, contact_id = :contact,
                   title = :title, updated_at = now()
             WHERE ticket_id = :t
            """, params);
        jdbc.update("UPDATE sales.deal_party SET is_headline = FALSE, updated_at = now() WHERE ticket_id = :t AND is_headline", params);
        jdbc.update("UPDATE sales.deal_party SET is_headline = TRUE, updated_at = now() WHERE party_id = :headline AND ticket_id = :t", params);
    }

    /** The reverse of the split's {@link #moveQuotations}: the child's documents go back to the original party. */
    public void returnQuotations(long childTicketId, long toTicketId, long toPartyId) {
        jdbc.update("""
            UPDATE sales.quotation SET ticket_id = :toTicket, party_id = :toParty, updated_at = now()
             WHERE ticket_id = :child
               AND party_id IN (SELECT c.party_id FROM sales.deal_party c
                                  JOIN sales.deal_party o ON o.party_id = :toParty AND o.customer_id = c.customer_id
                                 WHERE c.ticket_id = :child)
            """, Map.of("child", childTicketId, "toTicket", toTicketId, "toParty", toPartyId));
    }

    public void markOutcomeUndone(long ticketId, long outcomeId, long actorId, String reason) {
        jdbc.update("""
            INSERT INTO sales.bid_outcome (outcome_id, ticket_id, undone_at, undone_by, undo_reason)
            VALUES (:o, :t, now(), :by, :reason)
            ON CONFLICT (outcome_id) DO UPDATE SET undone_at = now(), undone_by = :by, undo_reason = :reason
            """, ids(ticketId, outcomeId).addValue("by", actorId).addValue("reason", reason));
    }

    // ── the editor's "this project already has your deal" prompt ────────────────────────────

    /**
     * The actor's (or, for {@code allReps}, anyone's) ACTIVE, pre-outcome deals whose project name matches
     * {@code nameKey} ({@code customers.project.name_key}: lower-cased, whitespace-collapsed). Newest first.
     */
    public List<OpenDealDto> findOpenDealsForProject(String nameKey, long actorId, boolean allReps) {
        List<OpenDealDto> deals = jdbc.query("""
            SELECT t.ticket_id, t.code, p.name AS project_name, t.sales_stage, t.customer_name,
                   (SELECT COUNT(*) FROM sales.deal_party b WHERE b.ticket_id = t.ticket_id AND b.role = 'BUYER') AS buyer_count
              FROM sales.ticket t
              JOIN customers.project p ON p.project_id = t.project_id
             WHERE p.name_key = :nameKey
               AND t.lifecycle = 'ACTIVE'
               AND t.status NOT IN ('closed', 'cancelled')
               AND t.parent_ticket_id IS NULL
               AND t.sales_stage IN ('LEAD_APPROACH','PRESENTATION','SPEC_APPROVED','QUOTE_DESIGN_SIDE','QUOTE_OWNER',
                                     'OWNER_SIGNOFF','AWAITING_BUYER','QUOTE_BUYER','NEGOTIATION')
               AND NOT EXISTS (SELECT 1 FROM sales.deal_party a WHERE a.ticket_id = t.ticket_id AND a.status = 'AWARDED')
               AND (:allReps OR t.created_by = :actorId OR t.keyed_by = :actorId)
             ORDER BY t.ticket_id DESC
             LIMIT 10
            """, new MapSqlParameterSource().addValue("nameKey", nameKey).addValue("actorId", actorId).addValue("allReps", allReps),
            (rs, n) -> new OpenDealDto(rs.getLong("ticket_id"), rs.getString("code"), rs.getString("project_name"),
                rs.getString("sales_stage"), rs.getString("customer_name"), rs.getInt("buyer_count"), List.of()));
        return deals.stream().map(d -> new OpenDealDto(d.id(), d.code(), d.projectName(), d.salesStage(), d.customerName(),
            d.buyerCount(), jdbc.query("""
                SELECT p.party_id, c.name AS customer_name, p.role, p.status
                  FROM sales.deal_party p JOIN customers.customer c ON c.customer_id = p.customer_id
                 WHERE p.ticket_id = :ticketId
                 ORDER BY CASE p.role WHEN 'DESIGNER' THEN 0 WHEN 'OWNER' THEN 1 ELSE 2 END, p.party_id
                """, Map.of("ticketId", d.id()),
                (rs, n) -> new OpenDealPartyDto(rs.getLong("party_id"), rs.getString("customer_name"),
                    rs.getString("role"), rs.getString("status"))))).toList();
    }

    /** The same normalisation as {@code customers.project.name_key} (V204), so the two can never disagree. */
    public static String nameKey(String name) {
        return name == null ? "" : name.trim().toLowerCase().replaceAll("\\s+", " ");
    }

    private static DealPartyDto map(ResultSet rs) throws SQLException {
        BigDecimal subtotal = rs.getBigDecimal("latest_subtotal");
        BigDecimal amount = null;
        if (subtotal != null) {
            String language = rs.getString("latest_language");
            amount = subtotal.add(WastageCalculator.vat(subtotal,
                language == null ? WastageCalculator.DOCUMENT_LANGUAGE_TH : language));
        }
        return new DealPartyDto(
            rs.getLong("party_id"), rs.getLong("ticket_id"), rs.getLong("customer_id"), rs.getString("customer_name"),
            nullableLong(rs, "contact_id"), rs.getString("contact_name"), rs.getString("contact_phone"), rs.getString("contact_position"),
            rs.getString("role"), rs.getString("status"), rs.getString("not_awarded_reason"), rs.getBoolean("is_headline"),
            nullableLong(rs, "split_ticket_id"), rs.getString("split_ticket_code"),
            nullableLong(rs, "latest_quotation_id"), rs.getString("latest_quotation_number"),
            rs.getString("latest_quotation_status"), amount,
            nullableLong(rs, "added_by"), instant(rs, "created_at"), instant(rs, "updated_at"));
    }

    private static Long nullableLong(ResultSet rs, String column) throws SQLException {
        long v = rs.getLong(column);
        return rs.wasNull() ? null : v;
    }

    private static Instant instant(ResultSet rs, String column) throws SQLException {
        Timestamp ts = rs.getTimestamp(column);
        return ts == null ? null : ts.toInstant();
    }
}
