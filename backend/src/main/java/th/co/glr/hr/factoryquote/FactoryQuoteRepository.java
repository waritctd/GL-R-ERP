package th.co.glr.hr.factoryquote;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.LocalDate;
import java.time.Year;
import java.time.ZoneId;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.EmptyResultDataAccessException;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.support.GeneratedKeyHolder;
import org.springframework.stereotype.Repository;
import th.co.glr.hr.attachment.FileAttachmentBlobRepository;
import th.co.glr.hr.factoryquote.FactoryQuoteDtos.FactoryQuoteAttachmentDto;
import th.co.glr.hr.factoryquote.FactoryQuoteDtos.FactoryQuoteDto;
import th.co.glr.hr.factoryquote.FactoryQuoteDtos.FactoryQuoteItemDto;
import th.co.glr.hr.factoryquote.FactoryQuoteRequests.ReceiveFactoryQuoteItemRequest;

@Repository
public class FactoryQuoteRepository {
    private final NamedParameterJdbcTemplate jdbc;
    private final FileAttachmentBlobRepository blobs;

    @Autowired
    public FactoryQuoteRepository(NamedParameterJdbcTemplate jdbc, FileAttachmentBlobRepository blobs) {
        this.jdbc = jdbc;
        this.blobs = blobs;
    }

    /** Legacy/test convenience overload -- see LeaveAttachmentRepository's own dual-constructor javadoc for why. */
    public FactoryQuoteRepository(NamedParameterJdbcTemplate jdbc) {
        this(jdbc, new FileAttachmentBlobRepository(jdbc));
    }

    public String nextQuoteCode() {
        Long seq = jdbc.queryForObject("SELECT nextval('sales.factory_quote_code_seq')", Map.of(), Long.class);
        return "FQ-" + Year.now(ZoneId.of("Asia/Bangkok")) + "-" + String.format("%04d", seq == null ? 0 : seq);
    }

    /** {@code defaultCurrency} is seeded from the lines' Sales-requested currency; null = THB. */
    public long createDraft(long pricingRequestId, Long factoryId, String factoryName, String emailTo,
                            String subject, String body, long actorId, String defaultCurrency) {
        Long id = jdbc.queryForObject("""
            INSERT INTO sales.factory_quote
                (quote_code, pricing_request_id, factory_id, factory_name_snapshot,
                 status, email_to, email_subject, email_body, default_currency, created_by)
            VALUES
                (:quoteCode, :pricingRequestId, :factoryId, :factoryName,
                 'DRAFT', :emailTo, :subject, :body, :currency, :createdBy)
            RETURNING factory_quote_id
            """,
            new MapSqlParameterSource()
                .addValue("quoteCode", nextQuoteCode())
                .addValue("pricingRequestId", pricingRequestId)
                .addValue("factoryId", factoryId)
                .addValue("factoryName", factoryName)
                .addValue("emailTo", emailTo)
                .addValue("subject", subject)
                .addValue("body", body)
                .addValue("currency", defaultCurrency == null ? "THB" : defaultCurrency)
                .addValue("createdBy", actorId),
            Long.class);
        long quoteId = id == null ? 0L : id;
        jdbc.update("""
            UPDATE sales.factory_quote
               SET root_factory_quote_id = :id
             WHERE factory_quote_id = :id
            """, Map.of("id", quoteId));
        return quoteId;
    }

    public void insertDraftItems(long quoteId, List<Long> pricingRequestItemIds) {
        MapSqlParameterSource[] batch = new MapSqlParameterSource[pricingRequestItemIds.size()];
        for (int i = 0; i < pricingRequestItemIds.size(); i++) {
            batch[i] = new MapSqlParameterSource()
                .addValue("quoteId", quoteId)
                .addValue("pricingRequestItemId", pricingRequestItemIds.get(i))
                .addValue("sortOrder", i);
        }
        // When Sales locked a price unit / currency on the line, the draft item starts from
        // THOSE (unit_basis = requested_price_unit_basis, currency = requested_currency); a legacy line
        // (both NULL) seeds from the request item's own unit basis. quoted_quantity/quoted_unit stay
        // the request quantity and the PER_SQM/PER_BOX/PER_LINEAR_M dimension fields stay NULL for
        // import to fill. unit_basis is otherwise copied verbatim from the request item's own
        // canonical requested_unit_basis rather than re-derived from the free-text requested_unit —
        // a text guess has no way to express PER_BOX / PER_LINEAR_M and would silently seed
        // both as PER_PIECE. No COALESCE needed: requested_unit_basis is NOT NULL and
        // CHECK-constrained to the same four codes this column already requires, so a
        // direct copy always satisfies both sides.
        jdbc.batchUpdate("""
            INSERT INTO sales.factory_quote_item
                (factory_quote_id, pricing_request_item_id, quoted_quantity, quoted_unit, unit_basis, currency, sort_order)
            SELECT :quoteId, pri.pricing_request_item_id, pri.requested_qty, pri.requested_unit,
                   COALESCE(pri.requested_price_unit_basis, pri.requested_unit_basis),
                   pri.requested_currency,
                   :sortOrder
              FROM sales.pricing_request_item pri
             WHERE pri.pricing_request_item_id = :pricingRequestItemId
            """, batch);
    }

    /**
     * Appends newly-resolved pricing-request items onto an EXISTING DRAFT quote, continuing its
     * {@code sort_order} sequence. Companion to {@link #insertDraftItems} for {@code
     * FactoryQuoteService#generateDrafts}: a re-run that resolves MORE lines onto
     * a factory that already has a DRAFT quote must not strand them, but must also not disturb
     * the lines the draft already has. Callers MUST pre-filter {@code pricingRequestItemIds} down
     * to ids not already present on the quote (see {@code
     * FactoryQuoteService#addNewlyResolvedItemsToExistingDraft}) — this method does not
     * deduplicate, so passing an id the quote already has would insert it a second time rather
     * than raise anything, silently corrupting the quote's item list.
     *
     * <p>Past {@code DRAFT}, go through {@link #addItemToContactedQuote}, which keeps an answered
     * quote's history. Enforcing that is the caller's job, same division of labour as every other
     * status guard in this class.
     */
    public void addItemsToDraft(long quoteId, List<Long> pricingRequestItemIds) {
        if (pricingRequestItemIds.isEmpty()) {
            return;
        }
        Integer maxSortOrder = jdbc.queryForObject("""
            SELECT COALESCE(MAX(sort_order), -1) FROM sales.factory_quote_item WHERE factory_quote_id = :quoteId
            """, Map.of("quoteId", quoteId), Integer.class);
        int startAt = (maxSortOrder == null ? -1 : maxSortOrder) + 1;
        MapSqlParameterSource[] batch = new MapSqlParameterSource[pricingRequestItemIds.size()];
        for (int i = 0; i < pricingRequestItemIds.size(); i++) {
            batch[i] = new MapSqlParameterSource()
                .addValue("quoteId", quoteId)
                .addValue("pricingRequestItemId", pricingRequestItemIds.get(i))
                .addValue("sortOrder", startAt + i);
        }
        // Same unit_basis-copied-verbatim shape as insertDraftItems — see that method's Javadoc for why no COALESCE is
        // needed.
        jdbc.batchUpdate("""
            INSERT INTO sales.factory_quote_item
                (factory_quote_id, pricing_request_item_id, quoted_quantity, quoted_unit, unit_basis, currency, sort_order)
            SELECT :quoteId, pri.pricing_request_item_id, pri.requested_qty, pri.requested_unit,
                   COALESCE(pri.requested_price_unit_basis, pri.requested_unit_basis),
                   pri.requested_currency,
                   :sortOrder
              FROM sales.pricing_request_item pri
             WHERE pri.pricing_request_item_id = :pricingRequestItemId
            """, batch);
    }

    /**
     * Adds one blank line to a quote the factory was already contacted about. A REQUESTED quote has
     * no prices, so it gains the line in place. An answered quote is superseded by a revision at
     * RESPONSE_RECEIVED holding every saved line unchanged plus the blank one, in the quote's own
     * currency, so {@code markReady} refuses it until the line is priced.
     *
     * @return false when the quote had already moved on; the caller must treat that as a conflict.
     */
    public void lockQuoteChain(FactoryQuoteDto quote) {
        long rootId = quote.rootFactoryQuoteId() != null ? quote.rootFactoryQuoteId() : quote.id();
        jdbc.query("SELECT pg_advisory_xact_lock(:rootId)", Map.of("rootId", rootId), (rs, rowNum) -> 0);
    }

    public boolean addItemToContactedQuote(FactoryQuoteDto quote, long pricingRequestItemId, String revisionReason,
                                           long actorId) {
        if (FactoryQuoteStatus.REQUESTED.equals(quote.status())) {
            int touched = jdbc.update("""
                UPDATE sales.factory_quote SET updated_at = now()
                 WHERE factory_quote_id = :quoteId AND status = 'REQUESTED' AND is_current = TRUE
                """, Map.of("quoteId", quote.id()));
            if (touched == 0) {
                return false;
            }
            addItemsToDraft(quote.id(), List.of(pricingRequestItemId));
            return true;
        }
        if (supersede(quote.id()) == 0) {
            return false;
        }
        long revisionId = createRevision(quote, quote.supplierQuoteRef(), quote.defaultCurrency(), quote.paymentTerms(),
            quote.leadTimeText(), revisionReason, quote.negotiationNote(), actorId);
        // createRevision stamps received_at = now(); no new factory answer arrived here.
        jdbc.update("""
            UPDATE sales.factory_quote r
               SET received_at = p.received_at, note = p.note,
                   email_provider_message_id = p.email_provider_message_id
              FROM sales.factory_quote p
             WHERE r.factory_quote_id = :revisionId AND p.factory_quote_id = :parentId
            """, Map.of("revisionId", revisionId, "parentId", quote.id()));
        jdbc.update("""
            INSERT INTO sales.factory_quote_item
                (factory_quote_id, pricing_request_item_id, catalog_product_id_snapshot,
                 supplier_product_code, supplier_product_description, quoted_quantity,
                 quoted_unit, unit_basis, raw_unit_price, currency, minimum_order_quantity,
                 sqm_per_unit, pieces_per_box, linear_m_per_unit, lead_time_text,
                 availability_note, line_note, sort_order)
            SELECT :revisionId, pricing_request_item_id, catalog_product_id_snapshot,
                   supplier_product_code, supplier_product_description, quoted_quantity,
                   quoted_unit, unit_basis, raw_unit_price, currency, minimum_order_quantity,
                   sqm_per_unit, pieces_per_box, linear_m_per_unit, lead_time_text,
                   availability_note, line_note, sort_order
              FROM sales.factory_quote_item
             WHERE factory_quote_id = :parentId
            """, Map.of("revisionId", revisionId, "parentId", quote.id()));
        addItemsToDraft(revisionId, List.of(pricingRequestItemId));
        if (quote.defaultCurrency() != null) {
            jdbc.update("""
                UPDATE sales.factory_quote_item SET currency = :currency
                 WHERE factory_quote_id = :revisionId AND pricing_request_item_id = :itemId
                """, Map.of("currency", normalizeCurrency(quote.defaultCurrency()), "revisionId", revisionId,
                    "itemId", pricingRequestItemId));
        }
        return true;
    }

    public boolean updateDraft(long quoteId, String emailTo, String subject, String body, String note) {
        int rows = jdbc.update("""
            UPDATE sales.factory_quote
               SET email_to = COALESCE(NULLIF(BTRIM(:emailTo), ''), email_to),
                   email_subject = COALESCE(:subject, email_subject),
                   email_body = COALESCE(:body, email_body),
                   note = COALESCE(:note, note),
                   updated_at = now()
             WHERE factory_quote_id = :quoteId
               AND status = 'DRAFT'
            """,
            new MapSqlParameterSource()
                .addValue("quoteId", quoteId)
                .addValue("emailTo", emailTo)
                .addValue("subject", subject)
                .addValue("body", body)
                .addValue("note", note));
        return rows == 1;
    }

    /**
     * "ติดต่อโรงงานแล้ว" -- DRAFT -> REQUESTED with the contacted fields. Guarded on
     * {@code status = 'DRAFT'} so a double click / race is a 0-row no-op (caller throws 409) and the
     * first contacted date can never be overwritten (no undo, no edit).
     * {@code email_sent_at}/{@code sent_by} are kept in step with the new columns because older
     * readers (and the backfill's own reading of "sent") still key on them.
     */
    public int markContacted(long quoteId, LocalDate contactedOn, String note, long actorId) {
        return jdbc.update("""
            UPDATE sales.factory_quote
               SET status = 'REQUESTED',
                   contacted_on = :contactedOn,
                   contacted_note = :note,
                   contacted_by = :actorId,
                   contacted_at = now(),
                   email_sent_at = now(),
                   requested_at = now(),
                   sent_by = :actorId,
                   updated_at = now()
             WHERE factory_quote_id = :quoteId
               AND status = 'DRAFT'
               AND is_current
            """,
            new MapSqlParameterSource()
                .addValue("quoteId", quoteId)
                .addValue("contactedOn", contactedOn)
                .addValue("note", note)
                .addValue("actorId", actorId));
    }

    /**
     * Cancels every factory quote still ALIVE on a pricing request whose own life has ended —
     * the request was cancelled by its owner/the CEO ({@code PricingRequestService#cancel}) or its
     * deal went terminal ({@code PricingRequestService#cancelOpenForTicket}). Reached through
     * {@code PricingRequestRepository#cancelOpenChildrenForDeadRequest}, which is the single
     * cascade entry point for both of those paths.
     *
     * <p><strong>The predicate is a positive allowlist of the five NON-terminal statuses.</strong>
     * The three it omits are each terminal and must be left exactly as they are — {@code
     * NOT_AVAILABLE} (the factory declined; overwriting that with CANCELLED would destroy the
     * reason the quote died), {@code SUPERSEDED} (a later revision already replaced it), and
     * {@code CANCELLED} (idempotent no-op on a second call, not an error). Same allowlist
     * rationale as {@link #supersede}: a 9th {@code FactoryQuoteStatus} added later is
     * non-cancellable until someone deliberately opts it in, where a denylist would silently
     * admit it.
     *
     * <p><strong>Why not just {@code ('DRAFT','REQUESTED')}.</strong> {@link
     * th.co.glr.hr.pricingrequest.PricingRequestStatus} permits cancel through
     * APPROVED_FOR_QUOTATION, so the common case is a request whose quotes are all {@code
     * READY_FOR_COSTING} — and missing them would leave live, {@code is_current = TRUE} quotes
     * hanging off a CANCELLED request.
     *
     * <p>Setting {@code is_current = FALSE} alongside the status is required, not cosmetic:
     * {@code chk_factory_quote_current_terminal} permits {@code is_current = FALSE} only for
     * SUPERSEDED/CANCELLED, and {@code uq_factory_quote_current_factory} (partial, {@code WHERE
     * is_current = TRUE AND status <> 'CANCELLED'}) must stop matching these rows so a later quote
     * to the same factory on the same request does not collide with a dead one.
     *
     * @return the number of quotes actually cancelled; 0 is a legitimate outcome (nothing was
     *     alive), not a failure.
     */
    public int cancelOpenForPricingRequest(long pricingRequestId, String reason, long actorId) {
        int cancelled = cancelOpenQuoteRows(pricingRequestId, reason, actorId);
        // Pending lead-time changes on the dead request are withdrawn with it. Unconditional: a
        // change can be PENDING even when this call cancelled no quote row (e.g. the quotes were
        // already NOT_AVAILABLE).
        jdbc.update(th.co.glr.hr.pricingrequest.LeadTimeChangeRepository.AUTO_WITHDRAW_SQL
            .formatted("c.pricing_request_id = :pricingRequestId"), Map.of("pricingRequestId", pricingRequestId,
                "autoReason", th.co.glr.hr.pricingrequest.LeadTimeChangeRepository.AUTO_WITHDRAW_REASON));
        return cancelled;
    }

    private int cancelOpenQuoteRows(long pricingRequestId, String reason, long actorId) {
        return jdbc.update("""
            UPDATE sales.factory_quote
               SET status = 'CANCELLED',
                   is_current = FALSE,
                   cancel_reason = :reason,
                   cancelled_by = :actorId,
                   cancelled_at = now(),
                   updated_at = now()
             WHERE pricing_request_id = :pricingRequestId
               AND status IN ('DRAFT', 'REQUESTED', 'RESPONSE_RECEIVED', 'NEGOTIATING',
                              'READY_FOR_COSTING')
            """,
            new MapSqlParameterSource()
                .addValue("pricingRequestId", pricingRequestId)
                .addValue("reason", reason)
                .addValue("actorId", actorId));
    }

    public int updateFirstResponse(long quoteId, String supplierQuoteRef, String currency, String paymentTerms,
                                   String leadTimeText, String revisionReason, String negotiationNote) {
        return jdbc.update("""
            UPDATE sales.factory_quote
               SET status = 'RESPONSE_RECEIVED',
                   supplier_quote_ref = :supplierQuoteRef,
                   default_currency = :currency,
                   payment_terms = :paymentTerms,
                   lead_time_text = :leadTimeText,
                   revision_reason = :revisionReason,
                   negotiation_note = :negotiationNote,
                   received_at = now(),
                   updated_at = now()
             WHERE factory_quote_id = :quoteId
               AND status IN ('DRAFT', 'REQUESTED')
            """,
            new MapSqlParameterSource()
                .addValue("quoteId", quoteId)
                .addValue("supplierQuoteRef", supplierQuoteRef)
                .addValue("currency", normalizeCurrency(currency))
                .addValue("paymentTerms", paymentTerms)
                .addValue("leadTimeText", leadTimeText)
                .addValue("revisionReason", revisionReason)
                .addValue("negotiationNote", negotiationNote));
    }

    public long createRevision(FactoryQuoteDto previous, String supplierQuoteRef, String currency, String paymentTerms,
                               String leadTimeText, String revisionReason, String negotiationNote, long actorId) {
        // Legacy carried-forward rows have a NULL root (they are their own chain, revision 1).
        long rootId = previous.rootFactoryQuoteId() != null ? previous.rootFactoryQuoteId() : previous.id();
        jdbc.query("SELECT pg_advisory_xact_lock(:rootId)",
            Map.of("rootId", rootId), (rs, rowNum) -> 0);
        int nextRevision = jdbc.queryForObject("""
            SELECT COALESCE(MAX(revision_no), 0) + 1
              FROM sales.factory_quote
             WHERE COALESCE(root_factory_quote_id, factory_quote_id) = :rootId
            """, Map.of("rootId", rootId), Integer.class);
        Long id = jdbc.queryForObject("""
            INSERT INTO sales.factory_quote
                (quote_code, pricing_request_id, factory_id, factory_name_snapshot, status,
                 email_to, email_subject, email_body, email_sent_at, sent_by, requested_at,
                 supplier_quote_ref, default_currency, payment_terms, lead_time_text,
                 revision_reason, negotiation_note, received_at, root_factory_quote_id,
                 parent_factory_quote_id, revision_no, is_current, created_by,
                 contacted_on, contacted_note, contacted_by, contacted_at)
            VALUES
                (:quoteCode, :pricingRequestId, :factoryId, :factoryName, 'RESPONSE_RECEIVED',
                 :emailTo, :emailSubject, :emailBody, :emailSentAt, :sentBy, :requestedAt,
                 :supplierQuoteRef, :currency, :paymentTerms, :leadTimeText,
                 :revisionReason, :negotiationNote, now(), :rootId,
                 :parentId, :revisionNo, TRUE, :createdBy,
                 :contactedOn, :contactedNote, :contactedBy, :contactedAt)
            RETURNING factory_quote_id
            """,
            new MapSqlParameterSource()
                .addValue("quoteCode", nextQuoteCode())
                .addValue("pricingRequestId", previous.pricingRequestId())
                .addValue("factoryId", previous.factoryId())
                .addValue("factoryName", previous.factoryName())
                .addValue("emailTo", previous.emailTo())
                .addValue("emailSubject", previous.emailSubject())
                .addValue("emailBody", previous.emailBody())
                .addValue("emailSentAt", timestamp(previous.emailSentAt()))
                .addValue("sentBy", previous.sentBy())
                .addValue("requestedAt", timestamp(previous.requestedAt()))
                .addValue("supplierQuoteRef", supplierQuoteRef)
                .addValue("currency", normalizeCurrency(currency))
                .addValue("paymentTerms", paymentTerms)
                .addValue("leadTimeText", leadTimeText)
                .addValue("revisionReason", revisionReason)
                .addValue("negotiationNote", negotiationNote)
                .addValue("rootId", rootId)
                .addValue("parentId", previous.id())
                .addValue("revisionNo", nextRevision)
                .addValue("createdBy", actorId)
                // A price revision is the same conversation with the same factory, so who
                // contacted it, when and the note ride along (they are never re-entered).
                .addValue("contactedOn", previous.contactedOn())
                .addValue("contactedNote", previous.contactedNote())
                .addValue("contactedBy", previous.contactedBy())
                .addValue("contactedAt", timestamp(previous.contactedAt())),
            Long.class);
        return id == null ? 0L : id;
    }

    /**
     * Refuses to supersede a quote that has already left the live/negotiable lifecycle. A LIVE quote may be superseded (that's the normal revision path), a DEAD one may
     * not. The three excluded statuses are each terminal — no repository method in this file
     * transitions OUT of any of them: {@code NOT_AVAILABLE} (set by {@link #markNotAvailable}),
     * {@code SUPERSEDED} (set by this method itself — so a second call is an idempotent no-op,
     * not an error), {@code CANCELLED} (set by {@link #cancelOpenForPricingRequest}).
     *
     * <p>Uses a POSITIVE allowlist rather than the pricing-request's negative {@code status <>
     * 'SUPERSEDED' AND status <> 'CANCELLED'} guard ({@code
     * PricingRequestRepository#supersedeForCustomerRevision}, this method's sibling on the
     * PricingRequest aggregate) to match every OTHER status-guarded method already in this file
     * ({@link #updateDraft}, {@link #markContacted}, {@link #updateFirstResponse}, {@link
     * #startNegotiation}, {@link #markReady}, {@link #markNotAvailable}, {@link
     * #cancelOpenForPricingRequest}), which all use a positive {@code status IN (...)}/{@code
     * status = '...'}. An allowlist also fails safe: a 9th {@code FactoryQuoteStatus} added later
     * is non-supersedable until someone deliberately opts it in, where a denylist would silently
     * admit it. (No separate {@code is_current} check is needed: {@code
     * chk_factory_quote_current_terminal} already guarantees {@code is_current = TRUE} for every
     * status in this allowlist.)
     *
     * <p>The only production caller ({@code FactoryQuoteService#receive}) already restricts itself
     * to {@code RESPONSE_RECEIVED}/{@code NEGOTIATING}/{@code READY_FOR_COSTING} before calling
     * this — this predicate is the hardening for any FUTURE caller that reaches the repository
     * directly without that same service-level check.
     *
     * @return rows affected: 1 on a successful supersede, 0 when the quote was not in a
     *     supersedable status. The caller MUST treat 0 as a refusal, not silently ignore it.
     */
    public int supersede(long quoteId) {
        int rows = jdbc.update("""
            UPDATE sales.factory_quote
               SET status = 'SUPERSEDED',
                   is_current = FALSE,
                   updated_at = now()
             WHERE factory_quote_id = :quoteId
               AND status IN ('DRAFT','REQUESTED','RESPONSE_RECEIVED','NEGOTIATING','READY_FOR_COSTING')
            """, Map.of("quoteId", quoteId));
        if (rows > 0) {
            // A lead-time change raised on a row that is no longer current dies with it.
            jdbc.update(th.co.glr.hr.pricingrequest.LeadTimeChangeRepository.AUTO_WITHDRAW_SQL
                .formatted("c.factory_quote_id = :quoteId"), Map.of("quoteId", quoteId,
                    "autoReason", th.co.glr.hr.pricingrequest.LeadTimeChangeRepository.AUTO_WITHDRAW_REASON));
        }
        return rows;
    }

    public void replaceResponseItems(long quoteId, List<ReceiveFactoryQuoteItemRequest> items) {
        jdbc.update("DELETE FROM sales.factory_quote_item WHERE factory_quote_id = :quoteId", Map.of("quoteId", quoteId));
        MapSqlParameterSource[] batch = new MapSqlParameterSource[items.size()];
        for (int i = 0; i < items.size(); i++) {
            ReceiveFactoryQuoteItemRequest item = items.get(i);
            batch[i] = new MapSqlParameterSource()
                .addValue("quoteId", quoteId)
                .addValue("pricingRequestItemId", item.pricingRequestItemId())
                .addValue("supplierProductCode", item.supplierProductCode())
                .addValue("supplierProductDescription", item.supplierProductDescription())
                .addValue("quotedQuantity", item.quotedQuantity())
                .addValue("quotedUnit", item.quotedUnit())
                .addValue("unitBasis", item.unitBasis())
                .addValue("rawUnitPrice", item.rawUnitPrice())
                .addValue("currency", normalizeCurrency(item.currency()))
                .addValue("minimumOrderQuantity", item.minimumOrderQuantity())
                .addValue("sqmPerUnit", item.sqmPerUnit())
                .addValue("piecesPerBox", item.piecesPerBox())
                .addValue("linearMPerUnit", item.linearMPerUnit())
                .addValue("leadTimeText", item.leadTimeText())
                .addValue("availabilityNote", item.availabilityNote())
                .addValue("lineNote", item.lineNote())
                .addValue("sortOrder", i);
        }
        jdbc.batchUpdate("""
            INSERT INTO sales.factory_quote_item
                (factory_quote_id, pricing_request_item_id, supplier_product_code,
                 supplier_product_description, quoted_quantity, quoted_unit, unit_basis,
                 raw_unit_price, currency, minimum_order_quantity, sqm_per_unit,
                 pieces_per_box, linear_m_per_unit, lead_time_text, availability_note, line_note, sort_order)
            VALUES
                (:quoteId, :pricingRequestItemId, :supplierProductCode,
                 :supplierProductDescription, :quotedQuantity, :quotedUnit, :unitBasis,
                 :rawUnitPrice, :currency, :minimumOrderQuantity, :sqmPerUnit,
                 :piecesPerBox, :linearMPerUnit, :leadTimeText, :availabilityNote, :lineNote, :sortOrder)
            """, batch);
    }

    public int startNegotiation(long quoteId, String note) {
        return jdbc.update("""
            UPDATE sales.factory_quote
               SET status = 'NEGOTIATING',
                   negotiation_note = :note,
                   updated_at = now()
             WHERE factory_quote_id = :quoteId
               AND status = 'RESPONSE_RECEIVED'
               AND is_current = TRUE
            """, Map.of("quoteId", quoteId, "note", note));
    }

    public int markReady(long quoteId) {
        return jdbc.update("""
            UPDATE sales.factory_quote
               SET status = 'READY_FOR_COSTING',
                   updated_at = now()
             WHERE factory_quote_id = :quoteId
               AND status IN ('RESPONSE_RECEIVED', 'NEGOTIATING')
               AND is_current = TRUE
               AND NOT EXISTS (
                   SELECT 1 FROM sales.factory_quote_item fqi
                    WHERE fqi.factory_quote_id = sales.factory_quote.factory_quote_id
                      AND (fqi.raw_unit_price IS NULL
                           OR fqi.currency IS NULL
                           OR fqi.quoted_unit IS NULL
                           OR fqi.unit_basis IS NULL)
               )
               AND EXISTS (
                   SELECT 1 FROM sales.factory_quote_item fqi
                    WHERE fqi.factory_quote_id = sales.factory_quote.factory_quote_id
               )
            """, Map.of("quoteId", quoteId));
    }

    /** A PENDING lead-time change on this quote, read before supersede/markNotAvailable auto-withdraws it. */
    public boolean hasPendingLeadTimeChange(long quoteId) {
        return Boolean.TRUE.equals(jdbc.queryForObject(
            "SELECT EXISTS (SELECT 1 FROM sales.lead_time_change WHERE factory_quote_id = :quoteId AND status = 'PENDING')",
            Map.of("quoteId", quoteId), Boolean.class));
    }

    public int markNotAvailable(long quoteId, String reason, long actorId) {
        int rows = markNotAvailableRows(quoteId, reason, actorId);
        if (rows > 0) {
            // The quote is retired (still "current", but dead), so a change raised on it dies too.
            jdbc.update(th.co.glr.hr.pricingrequest.LeadTimeChangeRepository.AUTO_WITHDRAW_SQL
                .formatted("c.factory_quote_id = :quoteId"), Map.of("quoteId", quoteId,
                    "autoReason", th.co.glr.hr.pricingrequest.LeadTimeChangeRepository.AUTO_WITHDRAW_REASON));
        }
        return rows;
    }

    private int markNotAvailableRows(long quoteId, String reason, long actorId) {
        return jdbc.update("""
            UPDATE sales.factory_quote
               SET status = 'NOT_AVAILABLE',
                   note = :reason,
                   cancelled_by = :actorId,
                   updated_at = now()
             WHERE factory_quote_id = :quoteId
               AND status IN ('REQUESTED', 'RESPONSE_RECEIVED', 'NEGOTIATING')
               AND is_current = TRUE
            """, Map.of("quoteId", quoteId, "reason", reason, "actorId", actorId));
    }

    public void lockResponseIdempotencyKey(long actorId, String clientRequestId) {
        // Single 64-bit combined key via the pg_advisory_xact_lock(bigint) overload.
        jdbc.query("SELECT pg_advisory_xact_lock(hashtextextended(:lockKey, 0))",
            new MapSqlParameterSource()
                .addValue("lockKey", actorId + ":" + clientRequestId),
            (rs, rowNum) -> 0);
    }

    public Optional<FactoryQuoteResponseReceiptDto> findResponseReceipt(long actorId, String clientRequestId) {
        try {
            FactoryQuoteResponseReceiptDto dto = jdbc.queryForObject("""
                SELECT factory_quote_response_receipt_id, factory_quote_id, created_by,
                       client_request_id::text AS client_request_id, created_at
                  FROM sales.factory_quote_response_receipt
                 WHERE created_by = :actorId
                   AND client_request_id = CAST(:clientRequestId AS uuid)
                """,
                new MapSqlParameterSource()
                    .addValue("actorId", actorId)
                    .addValue("clientRequestId", clientRequestId),
                (rs, rowNum) -> mapResponseReceipt(rs));
            return Optional.ofNullable(dto);
        } catch (EmptyResultDataAccessException e) {
            return Optional.empty();
        }
    }

    /** Inserts the receipt unless one already exists for (created_by, client_request_id); returns empty in that
     * case instead of letting the unique index throw. */
    public Optional<FactoryQuoteResponseReceiptDto> createResponseReceiptIfAbsent(
        long factoryQuoteId, long actorId, String clientRequestId
    ) {
        List<FactoryQuoteResponseReceiptDto> inserted = jdbc.query("""
            INSERT INTO sales.factory_quote_response_receipt
                (factory_quote_id, created_by, client_request_id)
            VALUES
                (:factoryQuoteId, :actorId, CAST(:clientRequestId AS uuid))
            ON CONFLICT (created_by, client_request_id) DO NOTHING
            RETURNING factory_quote_response_receipt_id, factory_quote_id, created_by,
                      client_request_id::text AS client_request_id, created_at
            """,
            new MapSqlParameterSource()
                .addValue("factoryQuoteId", factoryQuoteId)
                .addValue("actorId", actorId)
                .addValue("clientRequestId", clientRequestId),
            (rs, rowNum) -> mapResponseReceipt(rs));
        return inserted.stream().findFirst();
    }

    public Optional<FactoryQuoteDto> find(long quoteId) {
        try {
            FactoryQuoteDto quote = jdbc.queryForObject(baseSelect() + " WHERE fq.factory_quote_id = :quoteId",
                Map.of("quoteId", quoteId), (rs, rowNum) -> mapQuote(rs, findItems(quoteId), findAttachments(quoteId)));
            return Optional.ofNullable(quote);
        } catch (EmptyResultDataAccessException e) {
            return Optional.empty();
        }
    }

    public List<FactoryQuoteDto> findByPricingRequest(long pricingRequestId) {
        return jdbc.query(baseSelect() + """
             WHERE fq.pricing_request_id = :pricingRequestId
             ORDER BY fq.factory_name_snapshot, fq.revision_no
            """,
                Map.of("pricingRequestId", pricingRequestId),
                (rs, rowNum) -> {
                    long id = rs.getLong("factory_quote_id");
                return mapQuote(rs, findItems(id), findAttachments(id));
            });
    }

    /**
     * Copies every CURRENT, {@code READY_FOR_COSTING} quote of {@code fromPricingRequestId} onto
     * {@code toPricingRequestId}, remapping each quote item's {@code pricing_request_item_id}
     * through {@code itemIdMapping} (parent item id -&gt; child item id).
     *
     * <p>Reissue-through-CEO-chain: when a customer-change revision
     * renegotiates only the commercial terms — every product and every requested quantity
     * identical to the parent's — Import is not made to re-ask the factory for prices that did not
     * change. {@code FactoryQuoteCarryForward} is the only caller and owns the decision about
     * WHEN this is safe; this method owns only the copy.
     *
     * <p>Copies are fresh roots, not revisions: each is its own {@code root_factory_quote_id}
     * (as {@link #createDraft} does), {@code parent_factory_quote_id} is left NULL and
     * {@code revision_no} is 1, because the
     * chain key {@code uq_factory_quote_chain_revision} is
     * {@code (COALESCE(root_factory_quote_id, factory_quote_id), revision_no)} — pointing the copy
     * at the parent's root would collide with the parent's own revision numbering, and the two
     * quotes belong to different pricing requests anyway. Each copy gets its own
     * {@code quote_code}.
     *
     * <p>{@code email_*}/{@code sent_by}/{@code requested_at} are copied verbatim so the audit
     * trail still shows which factory email actually produced these prices; {@code received_at} is
     * likewise the ORIGINAL receipt time, not now(). Nothing here fabricates a second conversation
     * with the factory that never happened.
     *
     * @return the ids of the quotes created, in factory-name order.
     */
    public List<Long> copyReadyQuotesToRevision(long fromPricingRequestId, long toPricingRequestId,
                                                Map<Long, Long> itemIdMapping, long actorId) {
        List<Long> sourceQuoteIds = jdbc.query("""
            SELECT factory_quote_id
              FROM sales.factory_quote
             WHERE pricing_request_id = :from
               AND is_current = TRUE
               AND status = 'READY_FOR_COSTING'
             ORDER BY factory_name_snapshot
            """, Map.of("from", fromPricingRequestId), (rs, rowNum) -> rs.getLong("factory_quote_id"));
        List<Long> created = new java.util.ArrayList<>();
        for (Long sourceQuoteId : sourceQuoteIds) {
            Long newQuoteId = jdbc.queryForObject("""
                INSERT INTO sales.factory_quote
                    (quote_code, pricing_request_id, factory_id, factory_name_snapshot, status,
                     email_to, email_subject, email_body, email_provider_message_id, email_sent_at,
                     sent_by, supplier_quote_ref, default_currency, payment_terms, lead_time_text,
                     note, negotiation_note, requested_at, received_at, revision_no,
                     revision_reason, is_current, created_by,
                     contacted_on, contacted_note, contacted_by, contacted_at)
                SELECT :quoteCode, :to, factory_id, factory_name_snapshot, 'READY_FOR_COSTING',
                       email_to, email_subject, email_body, email_provider_message_id, email_sent_at,
                       sent_by, supplier_quote_ref, default_currency, payment_terms, lead_time_text,
                       note, negotiation_note, requested_at, received_at, 1,
                       'Carried forward from pricing request ' || :from, TRUE, :actorId,
                       contacted_on, contacted_note, contacted_by, contacted_at
                  FROM sales.factory_quote
                 WHERE factory_quote_id = :sourceQuoteId
                RETURNING factory_quote_id
                """,
                new MapSqlParameterSource()
                    .addValue("quoteCode", nextQuoteCode())
                    .addValue("to", toPricingRequestId)
                    .addValue("from", fromPricingRequestId)
                    .addValue("actorId", actorId)
                    .addValue("sourceQuoteId", sourceQuoteId),
                Long.class);
            jdbc.update("""
                UPDATE sales.factory_quote
                   SET root_factory_quote_id = :id
                 WHERE factory_quote_id = :id
                """, Map.of("id", newQuoteId));
            // Item-by-item rather than INSERT ... SELECT with a join: the remapping lives in a Java Map (built by the
            // item-equivalence check that authorised this copy in the first place), and an item whose parent id is absent
            // from that map must be SKIPPED, not silently inserted with a dangling reference.
            for (FactoryQuoteItemDto item : findItems(sourceQuoteId)) {
                Long childItemId = itemIdMapping.get(item.pricingRequestItemId());
                if (childItemId == null) {
                    continue;
                }
                jdbc.update("""
                    INSERT INTO sales.factory_quote_item
                        (factory_quote_id, pricing_request_item_id, catalog_product_id_snapshot,
                         supplier_product_code, supplier_product_description, quoted_quantity,
                         quoted_unit, unit_basis, raw_unit_price, currency, minimum_order_quantity,
                         sqm_per_unit, pieces_per_box, linear_m_per_unit, lead_time_text,
                         availability_note, line_note, sort_order)
                    SELECT :newQuoteId, :childItemId, catalog_product_id_snapshot,
                           supplier_product_code, supplier_product_description, quoted_quantity,
                           quoted_unit, unit_basis, raw_unit_price, currency, minimum_order_quantity,
                           sqm_per_unit, pieces_per_box, linear_m_per_unit, lead_time_text,
                           availability_note, line_note, sort_order
                      FROM sales.factory_quote_item
                     WHERE factory_quote_item_id = :sourceItemId
                    """,
                    new MapSqlParameterSource()
                        .addValue("newQuoteId", newQuoteId)
                        .addValue("childItemId", childItemId)
                        .addValue("sourceItemId", item.id()));
            }
            created.add(newQuoteId);
        }
        return created;
    }

    /** Compensating delete for #copyReadyQuotesToRevision, used when the copy turns out not to satisfy
     * LandedCostCalculator.isFullyResolvable after all. Deliberately NOT left to a transaction rollback. An
     * explicit delete behaves identically in production and under test, which is the point. */
    public int deleteQuotes(List<Long> factoryQuoteIds) {
        if (factoryQuoteIds.isEmpty()) {
            return 0;
        }
        return jdbc.update("""
            DELETE FROM sales.factory_quote WHERE factory_quote_id IN (:ids)
            """, new MapSqlParameterSource().addValue("ids", factoryQuoteIds));
    }

    public Optional<FactoryQuoteDto> findCurrentByFactory(long pricingRequestId, String factoryName) {
        try {
            FactoryQuoteDto quote = jdbc.queryForObject(baseSelect() + """
                 WHERE fq.pricing_request_id = :pricingRequestId
                   AND fq.factory_name_snapshot = :factoryName
                   AND fq.is_current = TRUE
                   AND fq.status <> 'CANCELLED'
                """,
                Map.of("pricingRequestId", pricingRequestId, "factoryName", factoryName),
                (rs, rowNum) -> {
                    long id = rs.getLong("factory_quote_id");
                    return mapQuote(rs, findItems(id), findAttachments(id));
                });
            return Optional.ofNullable(quote);
        } catch (EmptyResultDataAccessException e) {
            return Optional.empty();
        }
    }

    public List<FactoryQuoteItemDto> findItems(long quoteId) {
        return jdbc.query("""
            SELECT factory_quote_item_id, factory_quote_id, pricing_request_item_id,
                   catalog_product_id_snapshot, supplier_product_code, supplier_product_description,
                   quoted_quantity, quoted_unit, unit_basis, raw_unit_price, currency,
                   minimum_order_quantity, sqm_per_unit, pieces_per_box, linear_m_per_unit,
                   lead_time_text, availability_note, line_note, sort_order
              FROM sales.factory_quote_item
             WHERE factory_quote_id = :quoteId
             ORDER BY sort_order, factory_quote_item_id
            """, Map.of("quoteId", quoteId), (rs, rowNum) -> mapItem(rs));
    }

    public List<FactoryQuoteAttachmentDto> findAttachments(long quoteId) {
        return jdbc.query("""
            SELECT attachment_id, owner_id AS factory_quote_id, file_name, mime_type,
                   file_size, uploaded_by, uploaded_at, deleted_at, deleted_by, delete_reason
              FROM hr.file_attachment
             WHERE domain = 'factory_quote'
               AND owner_id = :quoteId
             ORDER BY uploaded_at DESC, attachment_id DESC
            """, Map.of("quoteId", quoteId), (rs, rowNum) -> mapAttachment(rs));
    }

    /** True if any SUBMITTED costing was calculated against this quote (i.e. any sales.pricing_costing_item row it
     * produced points at this factory_quote_id). */
    public boolean existsSubmittedCostingReferencingQuote(long factoryQuoteId) {
        Boolean exists = jdbc.queryForObject("""
            SELECT EXISTS (
                SELECT 1
                  FROM sales.pricing_costing_item pci
                  JOIN sales.pricing_costing pc ON pc.pricing_costing_id = pci.pricing_costing_id
                 WHERE pci.factory_quote_id = :factoryQuoteId
                   AND pc.status = 'SUBMITTED'
            )
            """, Map.of("factoryQuoteId", factoryQuoteId), Boolean.class);
        return Boolean.TRUE.equals(exists);
    }

    /**
     * Storage durability: {@code filePath} here is the bare correlation key {@code
     * FileStorageService#storeInDatabase} computed, and {@code content} is inserted into {@code
     * hr.file_attachment_blob} in the SAME transaction as the {@code hr.file_attachment} insert
     * below ({@code FactoryQuoteService#uploadAttachment} is {@code @Transactional}), flipping
     * {@code storage_state} straight to {@code DATABASE}.
     */
    public FactoryQuoteAttachmentDto saveAttachmentWithContent(long quoteId, String fileName, String filePath,
                                                               String mimeType, Long fileSize, long uploadedBy,
                                                               byte[] content) {
        FactoryQuoteAttachmentDto saved = saveAttachment(quoteId, fileName, filePath, mimeType, fileSize, uploadedBy);
        blobs.saveContent(saved.id(), content);
        return saved;
    }

    public FactoryQuoteAttachmentDto saveAttachment(long quoteId, String fileName, String filePath,
                                                    String mimeType, Long fileSize, long uploadedBy) {
        GeneratedKeyHolder key = new GeneratedKeyHolder();
        jdbc.update("""
            INSERT INTO hr.file_attachment
                (domain, owner_id, file_name, file_path, mime_type, file_size, uploaded_by)
            VALUES
                ('factory_quote', :quoteId, :fileName, :filePath, :mimeType, :fileSize, :uploadedBy)
            """,
            new MapSqlParameterSource()
                .addValue("quoteId", quoteId)
                .addValue("fileName", fileName)
                .addValue("filePath", filePath)
                .addValue("mimeType", mimeType)
                .addValue("fileSize", fileSize)
                .addValue("uploadedBy", uploadedBy),
            key, new String[]{"attachment_id"});
        return findAttachment(key.getKey().longValue()).orElseThrow();
    }

    public Optional<FactoryQuoteAttachmentDto> findAttachment(long attachmentId) {
        try {
            FactoryQuoteAttachmentDto dto = jdbc.queryForObject("""
                SELECT attachment_id, owner_id AS factory_quote_id, file_name, mime_type,
                       file_size, uploaded_by, uploaded_at, deleted_at, deleted_by, delete_reason
                  FROM hr.file_attachment
                 WHERE attachment_id = :attachmentId
                   AND domain = 'factory_quote'
                """, Map.of("attachmentId", attachmentId), (rs, rowNum) -> mapAttachment(rs));
            return Optional.ofNullable(dto);
        } catch (EmptyResultDataAccessException e) {
            return Optional.empty();
        }
    }

    /** {@code (filePath, storageState)} pair for the download path's availability check. */
    public Optional<AttachmentFileLocation> findAttachmentFileLocation(long attachmentId) {
        try {
            return Optional.ofNullable(jdbc.queryForObject("""
                SELECT file_path, storage_state
                  FROM hr.file_attachment
                 WHERE attachment_id = :attachmentId
                   AND domain = 'factory_quote'
                """, Map.of("attachmentId", attachmentId),
                (rs, rowNum) -> new AttachmentFileLocation(rs.getString("file_path"), rs.getString("storage_state"))));
        } catch (EmptyResultDataAccessException e) {
            return Optional.empty();
        }
    }

    public record AttachmentFileLocation(String filePath, String storageState) {
    }

    /**
     * Audited tombstone: keeps the row and the stored file,
     * only records who deleted it, when, and why (no hard {@code DELETE} or
     * {@code Files.deleteIfExists}) — supplier evidence is append-only once recorded; only
     * {@code FactoryQuoteService.deleteAttachment}'s guards (not {@code READY_FOR_COSTING}, not
     * referenced by a {@code SUBMITTED} costing — see {@link #existsSubmittedCostingReferencingQuote})
     * decide whether tombstoning is even permitted. Guarded by {@code deleted_at IS NULL} so a
     * second call cannot overwrite an existing tombstone's {@code deleted_by}/{@code delete_reason}.
     */
    public int tombstoneAttachment(long attachmentId, long deletedBy, String reason) {
        return jdbc.update("""
            UPDATE hr.file_attachment
               SET deleted_at = now(),
                   deleted_by = :deletedBy,
                   delete_reason = :reason
             WHERE attachment_id = :attachmentId
               AND domain = 'factory_quote'
               AND deleted_at IS NULL
            """,
            new MapSqlParameterSource()
                .addValue("attachmentId", attachmentId)
                .addValue("deletedBy", deletedBy)
                .addValue("reason", reason));
    }

    private String baseSelect() {
        return """
            SELECT factory_quote_id, quote_code, pricing_request_id, factory_id, factory_name_snapshot,
                   status, email_to, email_subject, email_body, email_sent_at, sent_by,
                   supplier_quote_ref, default_currency, payment_terms, lead_time_text, note,
                   negotiation_note, requested_at, received_at, root_factory_quote_id,
                   parent_factory_quote_id, revision_no, revision_reason, is_current,
                   created_at, updated_at,
                   contacted_on, contacted_note, contacted_by, contacted_at
              FROM sales.factory_quote fq
            """;
    }

    private FactoryQuoteDto mapQuote(ResultSet rs, List<FactoryQuoteItemDto> items,
                                     List<FactoryQuoteAttachmentDto> attachments) throws SQLException {
        return new FactoryQuoteDto(
            rs.getLong("factory_quote_id"),
            rs.getString("quote_code"),
            rs.getLong("pricing_request_id"),
            nullableLong(rs, "factory_id"),
            rs.getString("factory_name_snapshot"),
            rs.getString("status"),
            rs.getString("email_to"),
            rs.getString("email_subject"),
            rs.getString("email_body"),
            instant(rs, "email_sent_at"),
            nullableLong(rs, "sent_by"),
            rs.getString("supplier_quote_ref"),
            rs.getString("default_currency"),
            rs.getString("payment_terms"),
            rs.getString("lead_time_text"),
            rs.getString("note"),
            rs.getString("negotiation_note"),
            instant(rs, "requested_at"),
            instant(rs, "received_at"),
            nullableLong(rs, "root_factory_quote_id"),
            nullableLong(rs, "parent_factory_quote_id"),
            rs.getInt("revision_no"),
            rs.getString("revision_reason"),
            rs.getBoolean("is_current"),
            rs.getTimestamp("created_at").toInstant(),
            rs.getTimestamp("updated_at").toInstant(),
            items,
            attachments,
            rs.getObject("contacted_on", LocalDate.class),
            rs.getString("contacted_note"),
            nullableLong(rs, "contacted_by"),
            instant(rs, "contacted_at")
        );
    }

    private FactoryQuoteItemDto mapItem(ResultSet rs) throws SQLException {
        return new FactoryQuoteItemDto(
            rs.getLong("factory_quote_item_id"),
            rs.getLong("factory_quote_id"),
            rs.getLong("pricing_request_item_id"),
            nullableLong(rs, "catalog_product_id_snapshot"),
            rs.getString("supplier_product_code"),
            rs.getString("supplier_product_description"),
            rs.getBigDecimal("quoted_quantity"),
            rs.getString("quoted_unit"),
            rs.getString("unit_basis"),
            rs.getBigDecimal("raw_unit_price"),
            rs.getString("currency"),
            rs.getBigDecimal("minimum_order_quantity"),
            rs.getBigDecimal("sqm_per_unit"),
            rs.getBigDecimal("pieces_per_box"),
            rs.getBigDecimal("linear_m_per_unit"),
            rs.getString("lead_time_text"),
            rs.getString("availability_note"),
            rs.getString("line_note"),
            rs.getInt("sort_order")
        );
    }

    private Long nullableLong(ResultSet rs, String column) throws SQLException {
        long value = rs.getLong(column);
        return rs.wasNull() ? null : value;
    }

    private FactoryQuoteAttachmentDto mapAttachment(ResultSet rs) throws SQLException {
        return new FactoryQuoteAttachmentDto(
            rs.getLong("attachment_id"),
            rs.getLong("factory_quote_id"),
            rs.getString("file_name"),
            rs.getString("mime_type"),
            nullableLong(rs, "file_size"),
            rs.getLong("uploaded_by"),
            rs.getTimestamp("uploaded_at").toInstant(),
            instant(rs, "deleted_at"),
            nullableLong(rs, "deleted_by"),
            rs.getString("delete_reason")
        );
    }

    private FactoryQuoteResponseReceiptDto mapResponseReceipt(ResultSet rs) throws SQLException {
        return new FactoryQuoteResponseReceiptDto(
            rs.getLong("factory_quote_response_receipt_id"),
            rs.getLong("factory_quote_id"),
            rs.getLong("created_by"),
            rs.getString("client_request_id"),
            rs.getTimestamp("created_at").toInstant()
        );
    }

    private java.time.Instant instant(ResultSet rs, String column) throws SQLException {
        Timestamp ts = rs.getTimestamp(column);
        return ts == null ? null : ts.toInstant();
    }

    private Timestamp timestamp(java.time.Instant value) {
        return value == null ? null : Timestamp.from(value);
    }

    private String normalizeCurrency(String currency) {
        return currency == null ? null : currency.trim().toUpperCase();
    }

    public record FactoryQuoteResponseReceiptDto(
        long id,
        long factoryQuoteId,
        long createdBy,
        String clientRequestId,
        java.time.Instant createdAt
    ) {}
}
