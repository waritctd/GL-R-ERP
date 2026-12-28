package th.co.glr.hr.dealquotation;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;

/**
 * Quotation v2 (direct deal quotation) — see docs/sales/quotation-v2-plan.md's "API" section for the
 * exact shape. Sales creates a deal, adds items straight onto a quotation with typed unit price +
 * discount (the pricing-request/factory-quote/CEO-costing chain is bypassed), the server computes
 * every number, and sales_manager/ceo approves.
 *
 * <p>Extends the SAME {@code sales.quotation}/{@code sales.quotation_item} aggregate the pricing
 * chain ({@code customerquotation/*}) already uses — tagged {@code origin =
 * 'DEAL_DIRECT'} so the two flows' rows never see each other (see V165's migration comment).
 */
public final class DealQuotationDtos {
    private DealQuotationDtos() {}

    public record DealQuotationDto(
        long id,
        String number,
        long ticketId,
        String docStatus,
        int revisionNo,
        Long parentQuotationId,
        long createdById,
        String createdByName,
        /** {@code hr.employee.first_name_en + last_name_en}, or null when the employee has none —
         * The ENGLISH document's signature block prints these and
         * FALLS BACK to the Thai name when blank, rather than printing an empty slot; the Thai
         * document never looks at them. Served on the DTO rather than resolved at render time so
         * the adapter stays the pure function it is documented to be. */
        String createdByNameEn,
        long salesRepId,
        String salesRepName,
        String salesRepNameEn,
        String salesRepPhone,
        Instant submittedAt,
        Long approvedById,
        String approvedByName,
        String approvedByNameEn,
        Instant approvedAt,
        String approvalNote,
        // The date the sales rep CREATED the quotation (Bangkok), for EVERY status — not the
        // approved date; the header cell the
        // renderer prints follows the same rule (DealQuotationRenderAdapter#toRenderModel), so the
        // UI and the document always agree. NOT offerDate (remark 1, วันที่รับจำนวน), which is a
        // separate rep-editable date.
        LocalDate quotationDate,
        String customerName,
        String customerAddress,
        String customerTaxId,
        String customerPhone,
        // ผู้สั่งซื้อ — the FROZEN snapshot V167 stores at create/update,
        // never a live read of the ticket's contact; null only on a pre-V167 row
        // whose ticket had no contact, which submit() refuses until one is chosen.
        Long contactId,
        String contactName,
        String contactPhone,
        String contactEmail,
        String projectName,
        String deptCode,
        String unitCode,
        LocalDate offerDate,
        Integer depositPercent,
        String remainderMode,
        Integer creditDays,
        Integer validityDays,
        LocalDate validityDate,
        /** "DAYS" (default) | "DATE" — remark 7's second variant.
         * Never null on the wire; a stored NULL (every pre-V178 row, and the whole legacy
         * customer-quotation path) normalises to DAYS on read. */
        String validityMode,
        /** DATE mode only — the exact "ภายในวันที่" deadline the rep typed. Null in DAYS mode. */
        LocalDate validityUntil,
        String customerNotes,
        /** "NET" | "SPECIAL_SQM" | "DIRECT_NET" (V168). Never null on the wire; a
         * stored NULL (every pre-V168 row) normalises to NET on read. Per-QUOTATION, because in
         * the owner's documents every tile row shares one mode. */
        String priceMode,
        /** "TH" | "EN" — quotation v3b (V169). Never null on the wire; a stored NULL (every pre-V169 row) normalises to
         * TH on read, which is the Thai F-SM-002 every document has been until now. */
        String documentLanguage,
        BigDecimal subtotalAmount,
        BigDecimal vatAmount,
        BigDecimal grandTotal,
        String currency,
        boolean approverHasSignature,
        // ── V179 — PRINT-ONLY name override: when admin fills in a quotation on
        // behalf of a sales rep, ผู้พิมพ์ reads the admin's name and พนักงานขาย the rep's.
        // NOT a change of deal ownership/access/commission — createdById/salesRepId (and every
        // access/commission decision built on them) are completely untouched; these seven fields
        // only ever change what DealQuotationRenderAdapter prints. Null (the default) means "use
        // the real name" — see that class's #printedByName /
        // #salesRepDisplayNameOrReal / #salesRepDisplayPhoneOrReal helpers.
        /** Overrides {@link #createdByName}/{@link #createdByNameEn} on the ผู้พิมพ์ slot when set. */
        Long printedByDisplayId,
        String printedByDisplayName,
        String printedByDisplayNameEn,
        /** Overrides #salesRepName/#salesRepNameEn/#salesRepPhone on the พนักงานขาย slot AND the header "Sales/{name}
         * T.{phone}" line when set. */
        Long salesRepDisplayId,
        String salesRepDisplayName,
        String salesRepDisplayNameEn,
        String salesRepDisplayPhone,
        /** V180, "ไม่เติม “คุณ” หน้าชื่อผู้สั่งซื้อ" — see
         * {@code DealQuotationRequests.UpsertDealQuotationRequest#omitContactHonorific}'s Javadoc.
         * {@code NOT NULL DEFAULT FALSE} on the column (V180), so this is never null once read from
         * the repository — unlike the {@code Boolean} on the request DTO, which is nullable on the
         * wire and resolved to this primitive by
         * {@code DealQuotationService#resolveOmitContactHonorific}. */
        boolean omitContactHonorific,
        /** V181, "ไม่รับมัดจำ" — see
         * {@code DealQuotationRequests.UpsertDealQuotationRequest#fullPaymentTerm}'s Javadoc. Null
         * on every row whose {@link #depositPercent} is not exactly 0, and on every LEGACY
         * zero-deposit row that predates this feature — {@code DealQuotationRenderAdapter} keeps
         * printing such a row's existing {@link #remainderMode}/{@link #creditDays}-based text
         * byte-for-byte when this is null, so an already-approved document never changes. */
        String fullPaymentTerm,
        /** "สร้างจากใบเดิม" / สั่งเหมือนเดิม (V186) — the APPROVED quotation this row
         * was CLONED from, for audit only. Null on every ordinary create/revision. Distinct from
         * {@link #parentQuotationId}: this column itself is never read by {@code approve}'s
         * ancestor walk, {@code hasOpenRevision}, or the "แก้" bucket predicate — see
         * {@code DealQuotationService#createReorder}. That does NOT mean
         * the source is immune from supersession — a deal may hold only ONE APPROVED
         * {@code DEAL_DIRECT} quotation, so once THIS row is itself approved, {@code approve}'s
         * SEPARATE same-ticket sweep (keyed on {@code doc_status}/{@code ticket_id}, not on this
         * column) supersedes the source then. Only clone CREATION leaves the source untouched. */
        Long derivedFromQuotationId,
        /** The source's own number at read time — a plain join, never frozen — purely so the UI can print
         * "สั่งเหมือนเดิมจาก {source.number}" without a second round trip. Null exactly when #derivedFromQuotationId
         * is null. */
        String derivedFromQuotationNumber,
        /** The source's own {@code docStatus} at read time — same live
         * join as {@link #derivedFromQuotationNumber}, added because the source's status is NOT
         * frozen at clone time: once the source (or the clone itself) is later approved, the
         * one-approved-per-deal sweep can flip the source from {@code APPROVED} to {@code
         * SUPERSEDED} at any point after the clone exists. The UI needs this to word the
         * provenance note correctly — "the original stays approved until approved" is only true
         * while this reads {@code APPROVED}; once it reads {@code SUPERSEDED}, something
         * (possibly NOT this clone) has already replaced it. Null exactly when
         * {@link #derivedFromQuotationId} is null. */
        String derivedFromQuotationStatus,
        List<DealQuotationItemDto> items,
        Instant createdAt,
        Instant updatedAt,
        // ── Pricing-request quotations (sales pricing redesign) ────────────────
        /** {@code 'DEAL_DIRECT'} or {@code 'PRICING_REQUEST'} — a quotation created from an
         * APPROVED-FOR-QUOTATION
         * pricing request via {@link DealQuotationService#createFromPricingRequest}, prefilled
         * from the CEO's {@code pricing_decision}. There is no server-side locked-price guard:
         * sales edits price freely and a CEO-re-approval flag follows. What this field
         * drives: the editor's CEO-comparison badge/marker UI, the extra-row refusal, the
         * linked-line identity guard, and the origin-aware view gate (M3) — see {@link
         * #priceChangedFromCeo}/{@link #itemsRemovedFromCeoCount} below for the flags themselves.
         * Never null on the wire — a stored NULL/legacy row reads as {@code DEAL_DIRECT}, see the
         * repository's own mapping. */
        String origin,
        /** Non-null exactly when #origin is PRICING_REQUEST — the source pricing request this quotation was created
         * from, so the editor can link back to it. Null for every DEAL_DIRECT row. */
        Long pricingRequestId,
        // ── Sales MAY edit price on a PRICING_REQUEST quotation,
        // subject to CEO re-approval — there is no server-side lock. These two fields are
        // the header half of that: whether the CHOSEN {@link #priceMode} itself still matches the
        // CEO's original decision, and what that original was, so the editor can show "ราคา CEO:
        // วิธี X" beside a changed price-mode picker. Recomputed fresh on every read, never stored.
        /** true when #origin is PRICING_REQUEST and the document's current #priceMode no longer matches #ceoPriceMode.
         * Always false for a DEAL_DIRECT row. */
        boolean priceModeChangedFromCeo,
        /** The CEO's ORIGINAL pricing_decision.price_mode for the decision this quotation was created from. Null for a
         * DEAL_DIRECT row. */
        String ceoPriceMode,
        /** {@code sales.pricing_request.request_code} (e.g. {@code "PCR-2026-0042"}) for
         * {@link #pricingRequestId} — joined in purely so the editor can print "สร้างจากคำขอราคา
         * {code}" without a second round trip. Null exactly when {@link #pricingRequestId} is
         * null. */
        String pricingRequestCode,
        /** Count of CEO-linked lines
         * dropped from this quotation since creation (V191). Always 0 for a {@code DEAL_DIRECT}
         * row (the concept is meaningless there — no line is ever CEO-linked). Drives the
         * header-level "รายการที่ CEO อนุมัติถูกลบออก N รายการ" marker, the removal-side
         * counterpart of {@link #priceModeChangedFromCeo} above. */
        int itemsRemovedFromCeoCount,
        /** Every CEO-linked line this quotation's decision
         * has that is NOT currently live on it, i.e. what {@code POST
         * .../items/{pricingDecisionItemId}/restore} can bring back. Empty for a DEAL_DIRECT row
         * or a PRICING_REQUEST row with nothing dropped ({@link #itemsRemovedFromCeoCount} and
         * this list's size always agree). Set via {@link #withRemovedCeoItems} — a SEPARATE
         * repository round trip ({@code findRemovedLinkedItems}), not baked into the main
         * {@code baseSelect}/{@code mapQuotation} join, because that query only ever runs for a
         * SINGLE PRICING_REQUEST-origin row (findById/update/restoreRemovedItem), never inside
         * the list/search loops (which stay DEAL_DIRECT-only) — see
         * {@code DealQuotationService#requireQuotation}. */
        List<DealQuotationRepository.RemovedLinkedItemDto> removedCeoItems,
        /** {@code sales.quotation.ordered_by_name} (V192): the picked contact's name, written by
         * {@code DealQuotationService} on every DRAFT save (null with no contact); a
         * revision/reorder copies it. Stored only, NEVER printed: the ผู้สั่งซื้อ signature slot is
         * always the dotted line the customer signs on (owner 2026-11-06). */
        String orderedByName,
        /** V192.1 — "ไม่แสดงชื่อโครงการในใบเสนอราคา"
         * ({@code sales.quotation.hide_project_name}). When {@code true},
         * {@code DealQuotationRenderAdapter} hands the renderer no project name, so the printed
         * document carries no "Project : …" line. {@link #projectName} itself is untouched — the
         * editor, the เอกสาร register and the deal still read it; only the customer's copy loses
         * it. {@code false} (the column default, and every pre-V192.1 row) prints the project,
         * exactly as before. Set per document by the rep; a revision / reorder clone inherits it. */
        boolean hideProjectName,
        /** V192.3 — how to reach the person named in {@link #orderedByName} (the editor's
         * ผู้ติดต่อ): {@code sales.quotation.ordered_by_phone}. Shown on the
         * quotation's details AND printed on the document's customer
         * contact line when filled: see {@code DealQuotationRenderAdapter#printedPhone}. It is
         * the ONLY phone that line prints. Not {@link #contactPhone}, the customer-master contact
         * snapshot, which that line does not print. Null when nobody typed one (every pre-V192.3 row). A revision / reorder
         * clone inherits it. */
        String orderedByPhone,
        /** V192.3 — the email beside {@link #orderedByPhone}
         * ({@code sales.quotation.ordered_by_email}); same contract (the ONLY e-mail the line
         * prints; {@link #contactEmail} is not printed there). */
        String orderedByEmail,
        /** {@code sales.quotation.recipient_type} — who this quotation is FOR: the source pricing
         * request's {@code DESIGNER/OWNER/BUYER} for a PRICING_REQUEST-origin row, {@code
         * UNSPECIFIED} for a DEAL_DIRECT row (see {@code DealQuotationRepository.InsertDraftParams}).
         * Read-only exposure of an already-persisted column:
         * the register shows it as a chip. Null only on a row read through a path that predates it. */
        String recipientType,
        /** sales.quotation.recipient_label — the free-text recipient name that goes with #recipientType (e.g. "คุณสมชาย
         * (ผู้ออกแบบ)"). Nullable. */
        String recipientLabel,
        // ── Quotation ↔ deal linking (.design/quotation-deal-link) ──
        /** sales.ticket.code of the deal this quotation hangs off (#ticketId) — joined in on list AND detail so
         * /quotations and the editor header can print "ดีล {code}" and link to it without a second round trip. Null
         * only if the ticket has no code. */
        String ticketCode,
        /** {@code sales.ticket.sales_stage} of that deal, read live (never frozen on the quotation). */
        String dealStage,
        /** {@code true} exactly when {@link #origin} is {@code LEGACY} — a pre-v2 {@code
         * customerquotation/} row ({@code sales.quotation.origin IS NULL}) that {@code GET
         * /api/deal-quotations} LISTS (shown read-only) but that no read-by-id
         * or mutation path on this engine will ever serve (they all 404 it). {@code false} for
         * {@code DEAL_DIRECT} and {@code PRICING_REQUEST}. */
        boolean readOnly,
        // ── Deal party (V204, docs/decisions/deal-party-model.md) ──
        /** {@code sales.quotation.party_id}: the deal party this document is addressed to. Null only on a
         * row older than V204 whose ticket had no customer. */
        Long partyId,
        /** {@code sales.deal_party.status} of that party, read LIVE (ACTIVE / QUOTED / NEGOTIATING / AWARDED /
         * AWARDED_SPLIT / NOT_AWARDED / WITHDRAWN); null when {@link #partyId} is null. */
        String partyStatus,
        /** {@code sales.deal_party.is_headline}: this party's quotation is the deal's headline amount. */
        boolean partyHeadline,
        /** BUYER parties on the deal, read live. More than one means sibling bids share this deal, so the
         * register groups them under the project. */
        int dealBuyerCount,
        /** V232 — how this quotation was approved: null = by a person (an approver); {@code REUSED_APPROVED_PRICE} = by the
         * add-on reuse rule (every line an approved item at its approved price, terms unchanged). Such a document prints no
         * approver name or signature; see {@link #approvalSourceNumbers}. */
        String approvalBasis,
        /** The quotation number(s) a rule approval rests on, comma-separated ("QT-2026-0005-1, QT-2026-0007-1"); null otherwise. */
        String approvalSourceNumbers,
        /** V278, "รับมัดจำ": ORDER (เมื่อสั่งซื้อสินค้า, default) or RESERVE (เพื่อยืนยันการจองสินค้า, no IR). NOT NULL on the column. */
        String depositKind,
        /** The deal's closed state, read live: {@code CANCELLED}, {@code LOST}, or null. Its quotations cannot be
         * created, revised, submitted or approved (DirectQuotationLocks#requireJobNotClosed). */
        String jobClosed,
        /** The deal's keyer (whoever typed it in), read live; null when nobody is recorded. The keyer passes every
         * owner gate (DealOwnership#isOwnerOrKeyer), so the screen needs it to offer what the server allows. */
        Long keyedById
    ) {
        /** The pre-V278 canonical shape (no {@link #depositKind}): defaults to ORDER. */
        public DealQuotationDto(
            long id, String number, long ticketId, String docStatus, int revisionNo, Long parentQuotationId,
            Long createdById, String createdByName, String createdByNameEn, long salesRepId, String salesRepName,
            String salesRepNameEn, String salesRepPhone, Instant submittedAt, Long approvedById, String approvedByName,
            String approvedByNameEn, Instant approvedAt, String approvalNote, LocalDate quotationDate,
            String customerName, String customerAddress, String customerTaxId, String customerPhone, Long contactId,
            String contactName, String contactPhone, String contactEmail, String projectName, String deptCode,
            String unitCode, LocalDate offerDate, Integer depositPercent, String remainderMode, Integer creditDays,
            Integer validityDays, LocalDate validityDate, String validityMode, LocalDate validityUntil,
            String customerNotes, String priceMode, String documentLanguage, BigDecimal subtotalAmount,
            BigDecimal vatAmount, BigDecimal grandTotal, String currency, boolean approverHasSignature,
            Long printedByDisplayId, String printedByDisplayName, String printedByDisplayNameEn,
            Long salesRepDisplayId, String salesRepDisplayName, String salesRepDisplayNameEn,
            String salesRepDisplayPhone, boolean omitContactHonorific, String fullPaymentTerm,
            Long derivedFromQuotationId, String derivedFromQuotationNumber, String derivedFromQuotationStatus,
            List<DealQuotationItemDto> items, Instant createdAt, Instant updatedAt, String origin,
            Long pricingRequestId, boolean priceModeChangedFromCeo, String ceoPriceMode, String pricingRequestCode,
            int itemsRemovedFromCeoCount, List<DealQuotationRepository.RemovedLinkedItemDto> removedCeoItems,
            String orderedByName, boolean hideProjectName, String orderedByPhone, String orderedByEmail,
            String recipientType, String recipientLabel, String ticketCode, String dealStage, boolean readOnly,
            Long partyId, String partyStatus, boolean partyHeadline, int dealBuyerCount,
            String approvalBasis, String approvalSourceNumbers) {
            this(id, number, ticketId, docStatus, revisionNo, parentQuotationId, createdById, createdByName,
                createdByNameEn, salesRepId, salesRepName, salesRepNameEn, salesRepPhone, submittedAt, approvedById,
                approvedByName, approvedByNameEn, approvedAt, approvalNote, quotationDate, customerName,
                customerAddress, customerTaxId, customerPhone, contactId, contactName, contactPhone, contactEmail,
                projectName, deptCode, unitCode, offerDate, depositPercent, remainderMode, creditDays, validityDays,
                validityDate, validityMode, validityUntil, customerNotes, priceMode, documentLanguage, subtotalAmount,
                vatAmount, grandTotal, currency, approverHasSignature, printedByDisplayId, printedByDisplayName,
                printedByDisplayNameEn, salesRepDisplayId, salesRepDisplayName, salesRepDisplayNameEn,
                salesRepDisplayPhone, omitContactHonorific, fullPaymentTerm, derivedFromQuotationId,
                derivedFromQuotationNumber, derivedFromQuotationStatus, items, createdAt, updatedAt, origin,
                pricingRequestId, priceModeChangedFromCeo, ceoPriceMode, pricingRequestCode, itemsRemovedFromCeoCount,
                removedCeoItems, orderedByName, hideProjectName, orderedByPhone, orderedByEmail, recipientType,
                recipientLabel, ticketCode, dealStage, readOnly, partyId, partyStatus, partyHeadline, dealBuyerCount,
                approvalBasis, approvalSourceNumbers, "ORDER", null, null);
        }

        /** This quotation carrying {@code kind} as its {@link #depositKind}. */
        public DealQuotationDto withDepositKind(String kind) {
            return new DealQuotationDto(id, number, ticketId, docStatus, revisionNo, parentQuotationId, createdById,
                createdByName, createdByNameEn, salesRepId, salesRepName, salesRepNameEn, salesRepPhone, submittedAt,
                approvedById, approvedByName, approvedByNameEn, approvedAt, approvalNote, quotationDate, customerName,
                customerAddress, customerTaxId, customerPhone, contactId, contactName, contactPhone, contactEmail,
                projectName, deptCode, unitCode, offerDate, depositPercent, remainderMode, creditDays, validityDays,
                validityDate, validityMode, validityUntil, customerNotes, priceMode, documentLanguage, subtotalAmount,
                vatAmount, grandTotal, currency, approverHasSignature, printedByDisplayId, printedByDisplayName,
                printedByDisplayNameEn, salesRepDisplayId, salesRepDisplayName, salesRepDisplayNameEn,
                salesRepDisplayPhone, omitContactHonorific, fullPaymentTerm, derivedFromQuotationId,
                derivedFromQuotationNumber, derivedFromQuotationStatus, items, createdAt, updatedAt, origin,
                pricingRequestId, priceModeChangedFromCeo, ceoPriceMode, pricingRequestCode, itemsRemovedFromCeoCount,
                removedCeoItems, orderedByName, hideProjectName, orderedByPhone, orderedByEmail, recipientType,
                recipientLabel, ticketCode, dealStage, readOnly, partyId, partyStatus, partyHeadline, dealBuyerCount,
                approvalBasis, approvalSourceNumbers, kind, jobClosed, keyedById);
        }

        /** The pre-V232 canonical shape (no {@link #approvalBasis}): approved by a person. */
        public DealQuotationDto(
            long id, String number, long ticketId, String docStatus, int revisionNo, Long parentQuotationId,
            Long createdById, String createdByName, String createdByNameEn, long salesRepId, String salesRepName,
            String salesRepNameEn, String salesRepPhone, Instant submittedAt, Long approvedById, String approvedByName,
            String approvedByNameEn, Instant approvedAt, String approvalNote, LocalDate quotationDate,
            String customerName, String customerAddress, String customerTaxId, String customerPhone, Long contactId,
            String contactName, String contactPhone, String contactEmail, String projectName, String deptCode,
            String unitCode, LocalDate offerDate, Integer depositPercent, String remainderMode, Integer creditDays,
            Integer validityDays, LocalDate validityDate, String validityMode, LocalDate validityUntil,
            String customerNotes, String priceMode, String documentLanguage, BigDecimal subtotalAmount,
            BigDecimal vatAmount, BigDecimal grandTotal, String currency, boolean approverHasSignature,
            Long printedByDisplayId, String printedByDisplayName, String printedByDisplayNameEn,
            Long salesRepDisplayId, String salesRepDisplayName, String salesRepDisplayNameEn,
            String salesRepDisplayPhone, boolean omitContactHonorific, String fullPaymentTerm,
            Long derivedFromQuotationId, String derivedFromQuotationNumber, String derivedFromQuotationStatus,
            List<DealQuotationItemDto> items, Instant createdAt, Instant updatedAt, String origin,
            Long pricingRequestId, boolean priceModeChangedFromCeo, String ceoPriceMode, String pricingRequestCode,
            int itemsRemovedFromCeoCount, List<DealQuotationRepository.RemovedLinkedItemDto> removedCeoItems,
            String orderedByName, boolean hideProjectName, String orderedByPhone, String orderedByEmail,
            String recipientType, String recipientLabel, String ticketCode, String dealStage, boolean readOnly,
            Long partyId, String partyStatus, boolean partyHeadline, int dealBuyerCount) {
            this(id, number, ticketId, docStatus, revisionNo, parentQuotationId, createdById, createdByName,
                createdByNameEn, salesRepId, salesRepName, salesRepNameEn, salesRepPhone, submittedAt, approvedById,
                approvedByName, approvedByNameEn, approvedAt, approvalNote, quotationDate, customerName,
                customerAddress, customerTaxId, customerPhone, contactId, contactName, contactPhone, contactEmail,
                projectName, deptCode, unitCode, offerDate, depositPercent, remainderMode, creditDays, validityDays,
                validityDate, validityMode, validityUntil, customerNotes, priceMode, documentLanguage, subtotalAmount,
                vatAmount, grandTotal, currency, approverHasSignature, printedByDisplayId, printedByDisplayName,
                printedByDisplayNameEn, salesRepDisplayId, salesRepDisplayName, salesRepDisplayNameEn,
                salesRepDisplayPhone, omitContactHonorific, fullPaymentTerm, derivedFromQuotationId,
                derivedFromQuotationNumber, derivedFromQuotationStatus, items, createdAt, updatedAt, origin,
                pricingRequestId, priceModeChangedFromCeo, ceoPriceMode, pricingRequestCode, itemsRemovedFromCeoCount,
                removedCeoItems, orderedByName, hideProjectName, orderedByPhone, orderedByEmail, recipientType,
                recipientLabel, ticketCode, dealStage, readOnly, partyId, partyStatus, partyHeadline, dealBuyerCount,
                null, null);
        }

        /** This quotation carrying the rule-approval marker (see {@link #approvalBasis}). */
        public DealQuotationDto withApprovalBasis(String basis, String sourceNumbers) {
            return new DealQuotationDto(id, number, ticketId, docStatus, revisionNo, parentQuotationId, createdById,
                createdByName, createdByNameEn, salesRepId, salesRepName, salesRepNameEn, salesRepPhone, submittedAt,
                approvedById, approvedByName, approvedByNameEn, approvedAt, approvalNote, quotationDate, customerName,
                customerAddress, customerTaxId, customerPhone, contactId, contactName, contactPhone, contactEmail,
                projectName, deptCode, unitCode, offerDate, depositPercent, remainderMode, creditDays, validityDays,
                validityDate, validityMode, validityUntil, customerNotes, priceMode, documentLanguage, subtotalAmount,
                vatAmount, grandTotal, currency, approverHasSignature, printedByDisplayId, printedByDisplayName,
                printedByDisplayNameEn, salesRepDisplayId, salesRepDisplayName, salesRepDisplayNameEn,
                salesRepDisplayPhone, omitContactHonorific, fullPaymentTerm, derivedFromQuotationId,
                derivedFromQuotationNumber, derivedFromQuotationStatus, items, createdAt, updatedAt, origin,
                pricingRequestId, priceModeChangedFromCeo, ceoPriceMode, pricingRequestCode, itemsRemovedFromCeoCount,
                removedCeoItems, orderedByName, hideProjectName, orderedByPhone, orderedByEmail, recipientType,
                recipientLabel, ticketCode, dealStage, readOnly, partyId, partyStatus, partyHeadline, dealBuyerCount,
                basis, sourceNumbers, depositKind, jobClosed, keyedById);
        }

        /** The shape without {@link #ticketCode}/{@link #dealStage}/{@link #readOnly} —
         * kept so every existing construction site (tests, mostly) compiles unchanged, the same
         * device {@code TicketSummaryDto} uses. Defaults to null/null/false, which is what
         * every one of those fixtures means (none of them is a LEGACY row). */
        public DealQuotationDto(
            long id, String number, long ticketId, String docStatus, int revisionNo,
            Long parentQuotationId, long createdById, String createdByName, String createdByNameEn,
            long salesRepId, String salesRepName, String salesRepNameEn, String salesRepPhone,
            Instant submittedAt, Long approvedById, String approvedByName, String approvedByNameEn,
            Instant approvedAt, String approvalNote, LocalDate quotationDate, String customerName,
            String customerAddress, String customerTaxId, String customerPhone, Long contactId,
            String contactName, String contactPhone, String contactEmail, String projectName,
            String deptCode, String unitCode, LocalDate offerDate, Integer depositPercent,
            String remainderMode, Integer creditDays, Integer validityDays, LocalDate validityDate,
            String validityMode, LocalDate validityUntil,
            String customerNotes, String priceMode, String documentLanguage, BigDecimal subtotalAmount,
            BigDecimal vatAmount, BigDecimal grandTotal, String currency, boolean approverHasSignature,
            Long printedByDisplayId, String printedByDisplayName, String printedByDisplayNameEn,
            Long salesRepDisplayId, String salesRepDisplayName, String salesRepDisplayNameEn,
            String salesRepDisplayPhone, boolean omitContactHonorific, String fullPaymentTerm,
            Long derivedFromQuotationId, String derivedFromQuotationNumber, String derivedFromQuotationStatus,
            List<DealQuotationItemDto> items, Instant createdAt, Instant updatedAt,
            String origin, Long pricingRequestId, boolean priceModeChangedFromCeo, String ceoPriceMode,
            String pricingRequestCode, int itemsRemovedFromCeoCount,
            List<DealQuotationRepository.RemovedLinkedItemDto> removedCeoItems, String orderedByName) {
            this(id, number, ticketId, docStatus, revisionNo, parentQuotationId, createdById, createdByName,
                createdByNameEn, salesRepId, salesRepName, salesRepNameEn, salesRepPhone, submittedAt,
                approvedById, approvedByName, approvedByNameEn, approvedAt, approvalNote, quotationDate,
                customerName, customerAddress, customerTaxId, customerPhone, contactId, contactName,
                contactPhone, contactEmail, projectName, deptCode, unitCode, offerDate, depositPercent,
                remainderMode, creditDays, validityDays, validityDate, validityMode, validityUntil,
                customerNotes, priceMode, documentLanguage, subtotalAmount, vatAmount, grandTotal, currency,
                approverHasSignature, printedByDisplayId, printedByDisplayName, printedByDisplayNameEn,
                salesRepDisplayId, salesRepDisplayName, salesRepDisplayNameEn, salesRepDisplayPhone,
                omitContactHonorific, fullPaymentTerm, derivedFromQuotationId, derivedFromQuotationNumber,
                derivedFromQuotationStatus, items, createdAt, updatedAt, origin, pricingRequestId,
                priceModeChangedFromCeo, ceoPriceMode, pricingRequestCode, itemsRemovedFromCeoCount,
                removedCeoItems, orderedByName, false, null, null, null, null, null, null, false, null, null, false, 0);
        }

        /** The shape with {@link #recipientType}/{@link #recipientLabel} but without
         * {@link #ticketCode}/{@link #dealStage}/{@link #readOnly} —
         * kept so every existing construction site (tests, mostly) compiles unchanged, the same
         * device {@code TicketSummaryDto} uses. Defaults to null/null/false, which is what
         * every one of those fixtures means (none of them is a LEGACY row). */
        public DealQuotationDto(
            long id, String number, long ticketId, String docStatus, int revisionNo,
            Long parentQuotationId, long createdById, String createdByName, String createdByNameEn,
            long salesRepId, String salesRepName, String salesRepNameEn, String salesRepPhone,
            Instant submittedAt, Long approvedById, String approvedByName, String approvedByNameEn,
            Instant approvedAt, String approvalNote, LocalDate quotationDate, String customerName,
            String customerAddress, String customerTaxId, String customerPhone, Long contactId,
            String contactName, String contactPhone, String contactEmail, String projectName,
            String deptCode, String unitCode, LocalDate offerDate, Integer depositPercent,
            String remainderMode, Integer creditDays, Integer validityDays, LocalDate validityDate,
            String validityMode, LocalDate validityUntil,
            String customerNotes, String priceMode, String documentLanguage, BigDecimal subtotalAmount,
            BigDecimal vatAmount, BigDecimal grandTotal, String currency, boolean approverHasSignature,
            Long printedByDisplayId, String printedByDisplayName, String printedByDisplayNameEn,
            Long salesRepDisplayId, String salesRepDisplayName, String salesRepDisplayNameEn,
            String salesRepDisplayPhone, boolean omitContactHonorific, String fullPaymentTerm,
            Long derivedFromQuotationId, String derivedFromQuotationNumber, String derivedFromQuotationStatus,
            List<DealQuotationItemDto> items, Instant createdAt, Instant updatedAt,
            String origin, Long pricingRequestId, boolean priceModeChangedFromCeo, String ceoPriceMode,
            String pricingRequestCode, int itemsRemovedFromCeoCount,
            List<DealQuotationRepository.RemovedLinkedItemDto> removedCeoItems, String orderedByName,
            String recipientType, String recipientLabel) {
            this(id, number, ticketId, docStatus, revisionNo, parentQuotationId, createdById, createdByName,
                createdByNameEn, salesRepId, salesRepName, salesRepNameEn, salesRepPhone, submittedAt,
                approvedById, approvedByName, approvedByNameEn, approvedAt, approvalNote, quotationDate,
                customerName, customerAddress, customerTaxId, customerPhone, contactId, contactName,
                contactPhone, contactEmail, projectName, deptCode, unitCode, offerDate, depositPercent,
                remainderMode, creditDays, validityDays, validityDate, validityMode, validityUntil,
                customerNotes, priceMode, documentLanguage, subtotalAmount, vatAmount, grandTotal, currency,
                approverHasSignature, printedByDisplayId, printedByDisplayName, printedByDisplayNameEn,
                salesRepDisplayId, salesRepDisplayName, salesRepDisplayNameEn, salesRepDisplayPhone,
                omitContactHonorific, fullPaymentTerm, derivedFromQuotationId, derivedFromQuotationNumber,
                derivedFromQuotationStatus, items, createdAt, updatedAt, origin, pricingRequestId,
                priceModeChangedFromCeo, ceoPriceMode, pricingRequestCode, itemsRemovedFromCeoCount,
                removedCeoItems, orderedByName, false, null, null, recipientType, recipientLabel, null, null, false, null, null, false, 0);
        }

        /** The pre-link shape from the sales-feedback rounds (main's canonical: through {@link
         * #orderedByEmail}, no {@link #recipientType}/{@link #recipientLabel}/{@link #ticketCode}/
         * {@link #dealStage}/{@link #readOnly}) — kept so every existing construction site (tests,
         * mostly) compiles unchanged. The deal-link fields default to null/null/null/null/false. */
        public DealQuotationDto(
            long id, String number, long ticketId, String docStatus, int revisionNo,
            Long parentQuotationId, long createdById, String createdByName, String createdByNameEn,
            long salesRepId, String salesRepName, String salesRepNameEn, String salesRepPhone,
            Instant submittedAt, Long approvedById, String approvedByName, String approvedByNameEn,
            Instant approvedAt, String approvalNote, LocalDate quotationDate, String customerName,
            String customerAddress, String customerTaxId, String customerPhone, Long contactId,
            String contactName, String contactPhone, String contactEmail, String projectName,
            String deptCode, String unitCode, LocalDate offerDate, Integer depositPercent,
            String remainderMode, Integer creditDays, Integer validityDays, LocalDate validityDate,
            String validityMode, LocalDate validityUntil,
            String customerNotes, String priceMode, String documentLanguage, BigDecimal subtotalAmount,
            BigDecimal vatAmount, BigDecimal grandTotal, String currency, boolean approverHasSignature,
            Long printedByDisplayId, String printedByDisplayName, String printedByDisplayNameEn,
            Long salesRepDisplayId, String salesRepDisplayName, String salesRepDisplayNameEn,
            String salesRepDisplayPhone, boolean omitContactHonorific, String fullPaymentTerm,
            Long derivedFromQuotationId, String derivedFromQuotationNumber, String derivedFromQuotationStatus,
            List<DealQuotationItemDto> items, Instant createdAt, Instant updatedAt,
            String origin, Long pricingRequestId, boolean priceModeChangedFromCeo, String ceoPriceMode,
            String pricingRequestCode, int itemsRemovedFromCeoCount,
            List<DealQuotationRepository.RemovedLinkedItemDto> removedCeoItems, String orderedByName,
            boolean hideProjectName, String orderedByPhone, String orderedByEmail) {
            this(id, number, ticketId, docStatus, revisionNo, parentQuotationId, createdById, createdByName,
                createdByNameEn, salesRepId, salesRepName, salesRepNameEn, salesRepPhone, submittedAt,
                approvedById, approvedByName, approvedByNameEn, approvedAt, approvalNote, quotationDate,
                customerName, customerAddress, customerTaxId, customerPhone, contactId, contactName,
                contactPhone, contactEmail, projectName, deptCode, unitCode, offerDate, depositPercent,
                remainderMode, creditDays, validityDays, validityDate, validityMode, validityUntil,
                customerNotes, priceMode, documentLanguage, subtotalAmount, vatAmount, grandTotal, currency,
                approverHasSignature, printedByDisplayId, printedByDisplayName, printedByDisplayNameEn,
                salesRepDisplayId, salesRepDisplayName, salesRepDisplayNameEn, salesRepDisplayPhone,
                omitContactHonorific, fullPaymentTerm, derivedFromQuotationId, derivedFromQuotationNumber,
                derivedFromQuotationStatus, items, createdAt, updatedAt, origin, pricingRequestId,
                priceModeChangedFromCeo, ceoPriceMode, pricingRequestCode, itemsRemovedFromCeoCount,
                removedCeoItems, orderedByName, hideProjectName, orderedByPhone, orderedByEmail,
                null, null, null, null, false, null, null, false, 0);
        }

        /** The account view -- number, totals and each line's NET price stay; list price, discount and CEO pricing metadata are emptied. */
        public DealQuotationDto withoutPriceInternals() {
            return new DealQuotationDto(id, number, ticketId, docStatus, revisionNo, parentQuotationId, createdById, createdByName, createdByNameEn, salesRepId, salesRepName, salesRepNameEn, salesRepPhone, submittedAt, approvedById, approvedByName, approvedByNameEn, approvedAt, approvalNote, quotationDate, customerName, customerAddress, customerTaxId, customerPhone, contactId, contactName, contactPhone, contactEmail, projectName, deptCode, unitCode, offerDate, depositPercent, remainderMode, creditDays, validityDays, validityDate, validityMode, validityUntil, customerNotes, null, documentLanguage, subtotalAmount, vatAmount, grandTotal, currency, approverHasSignature, printedByDisplayId, printedByDisplayName, printedByDisplayNameEn, salesRepDisplayId, salesRepDisplayName, salesRepDisplayNameEn, salesRepDisplayPhone, omitContactHonorific, fullPaymentTerm, derivedFromQuotationId, derivedFromQuotationNumber, derivedFromQuotationStatus, items == null ? null : items.stream().map(DealQuotationItemDto::withoutPriceInternals).toList(), createdAt, updatedAt, origin, pricingRequestId, false, null, pricingRequestCode, 0, List.of(), orderedByName, hideProjectName, orderedByPhone, orderedByEmail, recipientType, recipientLabel, ticketCode, dealStage, readOnly, partyId, partyStatus, partyHeadline, dealBuyerCount, approvalBasis, approvalSourceNumbers, depositKind, jobClosed, keyedById);
        }

        /** This DTO carrying {@code value} as its {@link #keyedById}. */
        public DealQuotationDto withKeyedById(Long value) {
            return new DealQuotationDto(id, number, ticketId, docStatus, revisionNo, parentQuotationId,
                createdById, createdByName, createdByNameEn, salesRepId, salesRepName, salesRepNameEn,
                salesRepPhone, submittedAt, approvedById, approvedByName, approvedByNameEn, approvedAt,
                approvalNote, quotationDate, customerName, customerAddress, customerTaxId, customerPhone,
                contactId, contactName, contactPhone, contactEmail, projectName, deptCode, unitCode, offerDate,
                depositPercent, remainderMode, creditDays, validityDays, validityDate, validityMode,
                validityUntil, customerNotes, priceMode, documentLanguage, subtotalAmount, vatAmount,
                grandTotal, currency, approverHasSignature, printedByDisplayId, printedByDisplayName,
                printedByDisplayNameEn, salesRepDisplayId, salesRepDisplayName, salesRepDisplayNameEn,
                salesRepDisplayPhone, omitContactHonorific, fullPaymentTerm, derivedFromQuotationId,
                derivedFromQuotationNumber, derivedFromQuotationStatus, items, createdAt, updatedAt, origin,
                pricingRequestId, priceModeChangedFromCeo, ceoPriceMode, pricingRequestCode,
                itemsRemovedFromCeoCount, removedCeoItems, orderedByName, hideProjectName,
                orderedByPhone, orderedByEmail, recipientType, recipientLabel, ticketCode, dealStage, readOnly,
                partyId, partyStatus, partyHeadline, dealBuyerCount, approvalBasis, approvalSourceNumbers,
                depositKind, jobClosed, value);
        }

        /** This DTO carrying {@code value} as its {@link #jobClosed}. */
        public DealQuotationDto withJobClosed(String value) {
            return new DealQuotationDto(id, number, ticketId, docStatus, revisionNo, parentQuotationId,
                createdById, createdByName, createdByNameEn, salesRepId, salesRepName, salesRepNameEn,
                salesRepPhone, submittedAt, approvedById, approvedByName, approvedByNameEn, approvedAt,
                approvalNote, quotationDate, customerName, customerAddress, customerTaxId, customerPhone,
                contactId, contactName, contactPhone, contactEmail, projectName, deptCode, unitCode, offerDate,
                depositPercent, remainderMode, creditDays, validityDays, validityDate, validityMode,
                validityUntil, customerNotes, priceMode, documentLanguage, subtotalAmount, vatAmount,
                grandTotal, currency, approverHasSignature, printedByDisplayId, printedByDisplayName,
                printedByDisplayNameEn, salesRepDisplayId, salesRepDisplayName, salesRepDisplayNameEn,
                salesRepDisplayPhone, omitContactHonorific, fullPaymentTerm, derivedFromQuotationId,
                derivedFromQuotationNumber, derivedFromQuotationStatus, items, createdAt, updatedAt, origin,
                pricingRequestId, priceModeChangedFromCeo, ceoPriceMode, pricingRequestCode,
                itemsRemovedFromCeoCount, removedCeoItems, orderedByName, hideProjectName,
                orderedByPhone, orderedByEmail, recipientType, recipientLabel, ticketCode, dealStage, readOnly, partyId, partyStatus, partyHeadline, dealBuyerCount, approvalBasis, approvalSourceNumbers, depositKind, value, keyedById);
        }

        /** This DTO carrying #removedCeoItems — same device as DealQuotationItemDto#withCeoComparison (appended field
         * written after the shorter legacy constructors most call sites still build from). */
        public DealQuotationDto withRemovedCeoItems(List<DealQuotationRepository.RemovedLinkedItemDto> removedItems) {
            return new DealQuotationDto(id, number, ticketId, docStatus, revisionNo, parentQuotationId,
                createdById, createdByName, createdByNameEn, salesRepId, salesRepName, salesRepNameEn,
                salesRepPhone, submittedAt, approvedById, approvedByName, approvedByNameEn, approvedAt,
                approvalNote, quotationDate, customerName, customerAddress, customerTaxId, customerPhone,
                contactId, contactName, contactPhone, contactEmail, projectName, deptCode, unitCode, offerDate,
                depositPercent, remainderMode, creditDays, validityDays, validityDate, validityMode,
                validityUntil, customerNotes, priceMode, documentLanguage, subtotalAmount, vatAmount,
                grandTotal, currency, approverHasSignature, printedByDisplayId, printedByDisplayName,
                printedByDisplayNameEn, salesRepDisplayId, salesRepDisplayName, salesRepDisplayNameEn,
                salesRepDisplayPhone, omitContactHonorific, fullPaymentTerm, derivedFromQuotationId,
                derivedFromQuotationNumber, derivedFromQuotationStatus, items, createdAt, updatedAt, origin,
                pricingRequestId, priceModeChangedFromCeo, ceoPriceMode, pricingRequestCode,
                itemsRemovedFromCeoCount, removedItems, orderedByName, hideProjectName,
                orderedByPhone, orderedByEmail, recipientType, recipientLabel, ticketCode, dealStage, readOnly, partyId, partyStatus, partyHeadline, dealBuyerCount, approvalBasis, approvalSourceNumbers, depositKind, jobClosed, keyedById);
        }

        /** This DTO carrying value as its #orderedByName — same appended-field device as #withRemovedCeoItems, added
         * purely so a test/call site built from an older legacy constructor can still set it without repeating this
         * record's entire 66-argument canonical constructor by hand. */
        public DealQuotationDto withOrderedByName(String value) {
            return new DealQuotationDto(id, number, ticketId, docStatus, revisionNo, parentQuotationId,
                createdById, createdByName, createdByNameEn, salesRepId, salesRepName, salesRepNameEn,
                salesRepPhone, submittedAt, approvedById, approvedByName, approvedByNameEn, approvedAt,
                approvalNote, quotationDate, customerName, customerAddress, customerTaxId, customerPhone,
                contactId, contactName, contactPhone, contactEmail, projectName, deptCode, unitCode, offerDate,
                depositPercent, remainderMode, creditDays, validityDays, validityDate, validityMode,
                validityUntil, customerNotes, priceMode, documentLanguage, subtotalAmount, vatAmount,
                grandTotal, currency, approverHasSignature, printedByDisplayId, printedByDisplayName,
                printedByDisplayNameEn, salesRepDisplayId, salesRepDisplayName, salesRepDisplayNameEn,
                salesRepDisplayPhone, omitContactHonorific, fullPaymentTerm, derivedFromQuotationId,
                derivedFromQuotationNumber, derivedFromQuotationStatus, items, createdAt, updatedAt, origin,
                pricingRequestId, priceModeChangedFromCeo, ceoPriceMode, pricingRequestCode,
                itemsRemovedFromCeoCount, removedCeoItems, value, hideProjectName,
                orderedByPhone, orderedByEmail, recipientType, recipientLabel, ticketCode, dealStage, readOnly, partyId, partyStatus, partyHeadline, dealBuyerCount, approvalBasis, approvalSourceNumbers, depositKind, jobClosed, keyedById);
        }

        /** This DTO carrying {@code value} as its {@link #hideProjectName} — the same
         * appended-field device as {@link #withOrderedByName}: a test built from an older
         * constructor shape (none of which know this field) sets it here rather than repeating the
         * canonical constructor by hand. Only tests call it; {@code DealQuotationRepository}'s
         * mapper passes the column straight to the canonical constructor. */
        public DealQuotationDto withHideProjectName(boolean value) {
            return new DealQuotationDto(id, number, ticketId, docStatus, revisionNo, parentQuotationId,
                createdById, createdByName, createdByNameEn, salesRepId, salesRepName, salesRepNameEn,
                salesRepPhone, submittedAt, approvedById, approvedByName, approvedByNameEn, approvedAt,
                approvalNote, quotationDate, customerName, customerAddress, customerTaxId, customerPhone,
                contactId, contactName, contactPhone, contactEmail, projectName, deptCode, unitCode, offerDate,
                depositPercent, remainderMode, creditDays, validityDays, validityDate, validityMode,
                validityUntil, customerNotes, priceMode, documentLanguage, subtotalAmount, vatAmount,
                grandTotal, currency, approverHasSignature, printedByDisplayId, printedByDisplayName,
                printedByDisplayNameEn, salesRepDisplayId, salesRepDisplayName, salesRepDisplayNameEn,
                salesRepDisplayPhone, omitContactHonorific, fullPaymentTerm, derivedFromQuotationId,
                derivedFromQuotationNumber, derivedFromQuotationStatus, items, createdAt, updatedAt, origin,
                pricingRequestId, priceModeChangedFromCeo, ceoPriceMode, pricingRequestCode,
                itemsRemovedFromCeoCount, removedCeoItems, orderedByName, value,
                orderedByPhone, orderedByEmail, recipientType, recipientLabel, ticketCode, dealStage, readOnly, partyId, partyStatus, partyHeadline, dealBuyerCount, approvalBasis, approvalSourceNumbers, depositKind, jobClosed, keyedById);
        }

        /** The shape without {@link #itemsRemovedFromCeoCount} — kept so every existing
         * construction site (tests, mostly) compiles unchanged. Defaults to 0, correct for every
         * one of those fixtures (none dropped a CEO-linked line). */
        public DealQuotationDto(
            long id, String number, long ticketId, String docStatus, int revisionNo,
            Long parentQuotationId, long createdById, String createdByName, String createdByNameEn,
            long salesRepId, String salesRepName, String salesRepNameEn, String salesRepPhone,
            Instant submittedAt, Long approvedById, String approvedByName, String approvedByNameEn,
            Instant approvedAt, String approvalNote, LocalDate quotationDate, String customerName,
            String customerAddress, String customerTaxId, String customerPhone, Long contactId,
            String contactName, String contactPhone, String contactEmail, String projectName,
            String deptCode, String unitCode, LocalDate offerDate, Integer depositPercent,
            String remainderMode, Integer creditDays, Integer validityDays, LocalDate validityDate,
            String validityMode, LocalDate validityUntil,
            String customerNotes, String priceMode, String documentLanguage, BigDecimal subtotalAmount,
            BigDecimal vatAmount, BigDecimal grandTotal, String currency, boolean approverHasSignature,
            Long printedByDisplayId, String printedByDisplayName, String printedByDisplayNameEn,
            Long salesRepDisplayId, String salesRepDisplayName, String salesRepDisplayNameEn,
            String salesRepDisplayPhone, boolean omitContactHonorific, String fullPaymentTerm,
            Long derivedFromQuotationId, String derivedFromQuotationNumber, String derivedFromQuotationStatus,
            List<DealQuotationItemDto> items, Instant createdAt, Instant updatedAt,
            String origin, Long pricingRequestId, boolean priceModeChangedFromCeo, String ceoPriceMode,
            String pricingRequestCode) {
            this(id, number, ticketId, docStatus, revisionNo, parentQuotationId, createdById, createdByName,
                createdByNameEn, salesRepId, salesRepName, salesRepNameEn, salesRepPhone, submittedAt,
                approvedById, approvedByName, approvedByNameEn, approvedAt, approvalNote, quotationDate,
                customerName, customerAddress, customerTaxId, customerPhone, contactId, contactName,
                contactPhone, contactEmail, projectName, deptCode, unitCode, offerDate, depositPercent,
                remainderMode, creditDays, validityDays, validityDate, validityMode, validityUntil,
                customerNotes, priceMode, documentLanguage, subtotalAmount, vatAmount, grandTotal, currency,
                approverHasSignature, printedByDisplayId, printedByDisplayName, printedByDisplayNameEn,
                salesRepDisplayId, salesRepDisplayName, salesRepDisplayNameEn, salesRepDisplayPhone,
                omitContactHonorific, fullPaymentTerm, derivedFromQuotationId, derivedFromQuotationNumber,
                derivedFromQuotationStatus, items, createdAt, updatedAt, origin, pricingRequestId,
                priceModeChangedFromCeo, ceoPriceMode, pricingRequestCode, 0, List.of(), null, false, null, null,
                null, null, null, null, false, null, null, false, 0);
        }

        /** The shape without {@link #origin}/{@link #pricingRequestId}/CEO-comparison
         * fields — kept so every existing construction site (tests, mostly) compiles unchanged.
         * Defaults origin to {@code DEAL_DIRECT} and everything else to false/null. */
        public DealQuotationDto(
            long id, String number, long ticketId, String docStatus, int revisionNo,
            Long parentQuotationId, long createdById, String createdByName, String createdByNameEn,
            long salesRepId, String salesRepName, String salesRepNameEn, String salesRepPhone,
            Instant submittedAt, Long approvedById, String approvedByName, String approvedByNameEn,
            Instant approvedAt, String approvalNote, LocalDate quotationDate, String customerName,
            String customerAddress, String customerTaxId, String customerPhone, Long contactId,
            String contactName, String contactPhone, String contactEmail, String projectName,
            String deptCode, String unitCode, LocalDate offerDate, Integer depositPercent,
            String remainderMode, Integer creditDays, Integer validityDays, LocalDate validityDate,
            String validityMode, LocalDate validityUntil,
            String customerNotes, String priceMode, String documentLanguage, BigDecimal subtotalAmount,
            BigDecimal vatAmount, BigDecimal grandTotal, String currency, boolean approverHasSignature,
            Long printedByDisplayId, String printedByDisplayName, String printedByDisplayNameEn,
            Long salesRepDisplayId, String salesRepDisplayName, String salesRepDisplayNameEn,
            String salesRepDisplayPhone, boolean omitContactHonorific, String fullPaymentTerm,
            Long derivedFromQuotationId, String derivedFromQuotationNumber, String derivedFromQuotationStatus,
            List<DealQuotationItemDto> items, Instant createdAt, Instant updatedAt) {
            this(id, number, ticketId, docStatus, revisionNo, parentQuotationId, createdById, createdByName,
                createdByNameEn, salesRepId, salesRepName, salesRepNameEn, salesRepPhone, submittedAt,
                approvedById, approvedByName, approvedByNameEn, approvedAt, approvalNote, quotationDate,
                customerName, customerAddress, customerTaxId, customerPhone, contactId, contactName,
                contactPhone, contactEmail, projectName, deptCode, unitCode, offerDate, depositPercent,
                remainderMode, creditDays, validityDays, validityDate, validityMode, validityUntil,
                customerNotes, priceMode, documentLanguage, subtotalAmount, vatAmount, grandTotal, currency,
                approverHasSignature, printedByDisplayId, printedByDisplayName, printedByDisplayNameEn,
                salesRepDisplayId, salesRepDisplayName, salesRepDisplayNameEn, salesRepDisplayPhone,
                omitContactHonorific, fullPaymentTerm, derivedFromQuotationId, derivedFromQuotationNumber,
                derivedFromQuotationStatus, items, createdAt, updatedAt, "DEAL_DIRECT", null, false, null, null);
        }

        /** The shape without {@link #derivedFromQuotationId}/
         * {@link #derivedFromQuotationNumber}/{@link #derivedFromQuotationStatus} — kept so
         * every existing construction site (tests, mostly) compiles unchanged. Defaults all
         * three to null, which is correct for every one of those fixtures (none is a clone). */
        public DealQuotationDto(
            long id, String number, long ticketId, String docStatus, int revisionNo,
            Long parentQuotationId, long createdById, String createdByName, String createdByNameEn,
            long salesRepId, String salesRepName, String salesRepNameEn, String salesRepPhone,
            Instant submittedAt, Long approvedById, String approvedByName, String approvedByNameEn,
            Instant approvedAt, String approvalNote, LocalDate quotationDate, String customerName,
            String customerAddress, String customerTaxId, String customerPhone, Long contactId,
            String contactName, String contactPhone, String contactEmail, String projectName,
            String deptCode, String unitCode, LocalDate offerDate, Integer depositPercent,
            String remainderMode, Integer creditDays, Integer validityDays, LocalDate validityDate,
            String validityMode, LocalDate validityUntil,
            String customerNotes, String priceMode, String documentLanguage, BigDecimal subtotalAmount,
            BigDecimal vatAmount, BigDecimal grandTotal, String currency, boolean approverHasSignature,
            Long printedByDisplayId, String printedByDisplayName, String printedByDisplayNameEn,
            Long salesRepDisplayId, String salesRepDisplayName, String salesRepDisplayNameEn,
            String salesRepDisplayPhone, boolean omitContactHonorific, String fullPaymentTerm,
            List<DealQuotationItemDto> items, Instant createdAt, Instant updatedAt) {
            this(id, number, ticketId, docStatus, revisionNo, parentQuotationId, createdById, createdByName,
                createdByNameEn, salesRepId, salesRepName, salesRepNameEn, salesRepPhone, submittedAt,
                approvedById, approvedByName, approvedByNameEn, approvedAt, approvalNote, quotationDate,
                customerName, customerAddress, customerTaxId, customerPhone, contactId, contactName,
                contactPhone, contactEmail, projectName, deptCode, unitCode, offerDate, depositPercent,
                remainderMode, creditDays, validityDays, validityDate, validityMode, validityUntil,
                customerNotes, priceMode, documentLanguage, subtotalAmount, vatAmount, grandTotal, currency,
                approverHasSignature, printedByDisplayId, printedByDisplayName, printedByDisplayNameEn,
                salesRepDisplayId, salesRepDisplayName, salesRepDisplayNameEn, salesRepDisplayPhone,
                omitContactHonorific, fullPaymentTerm, null, null, null, items, createdAt, updatedAt);
        }

        /** The pre-V180/V181 shape (no #omitContactHonorific/#fullPaymentTerm) — kept so every existing construction
         * site (tests, mostly) compiles unchanged. */
        public DealQuotationDto(
            long id, String number, long ticketId, String docStatus, int revisionNo,
            Long parentQuotationId, long createdById, String createdByName, String createdByNameEn,
            long salesRepId, String salesRepName, String salesRepNameEn, String salesRepPhone,
            Instant submittedAt, Long approvedById, String approvedByName, String approvedByNameEn,
            Instant approvedAt, String approvalNote, LocalDate quotationDate, String customerName,
            String customerAddress, String customerTaxId, String customerPhone, Long contactId,
            String contactName, String contactPhone, String contactEmail, String projectName,
            String deptCode, String unitCode, LocalDate offerDate, Integer depositPercent,
            String remainderMode, Integer creditDays, Integer validityDays, LocalDate validityDate,
            String validityMode, LocalDate validityUntil,
            String customerNotes, String priceMode, String documentLanguage, BigDecimal subtotalAmount,
            BigDecimal vatAmount, BigDecimal grandTotal, String currency, boolean approverHasSignature,
            Long printedByDisplayId, String printedByDisplayName, String printedByDisplayNameEn,
            Long salesRepDisplayId, String salesRepDisplayName, String salesRepDisplayNameEn,
            String salesRepDisplayPhone,
            List<DealQuotationItemDto> items, Instant createdAt, Instant updatedAt) {
            this(id, number, ticketId, docStatus, revisionNo, parentQuotationId, createdById, createdByName,
                createdByNameEn, salesRepId, salesRepName, salesRepNameEn, salesRepPhone, submittedAt,
                approvedById, approvedByName, approvedByNameEn, approvedAt, approvalNote, quotationDate,
                customerName, customerAddress, customerTaxId, customerPhone, contactId, contactName,
                contactPhone, contactEmail, projectName, deptCode, unitCode, offerDate, depositPercent,
                remainderMode, creditDays, validityDays, validityDate, validityMode, validityUntil,
                customerNotes, priceMode, documentLanguage, subtotalAmount, vatAmount, grandTotal, currency,
                approverHasSignature, printedByDisplayId, printedByDisplayName, printedByDisplayNameEn,
                salesRepDisplayId, salesRepDisplayName, salesRepDisplayNameEn, salesRepDisplayPhone,
                false, null, items, createdAt, updatedAt);
        }

        /** The pre-V179 shape (no display-name override fields) — kept so every existing construction site (tests,
         * mostly) compiles unchanged. */
        public DealQuotationDto(
            long id, String number, long ticketId, String docStatus, int revisionNo,
            Long parentQuotationId, long createdById, String createdByName, String createdByNameEn,
            long salesRepId, String salesRepName, String salesRepNameEn, String salesRepPhone,
            Instant submittedAt, Long approvedById, String approvedByName, String approvedByNameEn,
            Instant approvedAt, String approvalNote, LocalDate quotationDate, String customerName,
            String customerAddress, String customerTaxId, String customerPhone, Long contactId,
            String contactName, String contactPhone, String contactEmail, String projectName,
            String deptCode, String unitCode, LocalDate offerDate, Integer depositPercent,
            String remainderMode, Integer creditDays, Integer validityDays, LocalDate validityDate,
            String validityMode, LocalDate validityUntil,
            String customerNotes, String priceMode, String documentLanguage, BigDecimal subtotalAmount,
            BigDecimal vatAmount, BigDecimal grandTotal, String currency, boolean approverHasSignature,
            List<DealQuotationItemDto> items, Instant createdAt, Instant updatedAt) {
            this(id, number, ticketId, docStatus, revisionNo, parentQuotationId, createdById, createdByName,
                createdByNameEn, salesRepId, salesRepName, salesRepNameEn, salesRepPhone, submittedAt,
                approvedById, approvedByName, approvedByNameEn, approvedAt, approvalNote, quotationDate,
                customerName, customerAddress, customerTaxId, customerPhone, contactId, contactName,
                contactPhone, contactEmail, projectName, deptCode, unitCode, offerDate, depositPercent,
                remainderMode, creditDays, validityDays, validityDate, validityMode, validityUntil,
                customerNotes, priceMode, documentLanguage, subtotalAmount, vatAmount, grandTotal, currency,
                approverHasSignature, null, null, null, null, null, null, null, items, createdAt, updatedAt);
        }

        /** The pre-V178 shape (no #validityMode/#validityUntil, and so also no V179 display-override fields) — kept so
         * every existing construction site (tests, mostly) compiles unchanged. Defaults to DAYS/null, which reads as
         * the day-count behaviour every one of those fixtures actually means. */
        public DealQuotationDto(
            long id, String number, long ticketId, String docStatus, int revisionNo,
            Long parentQuotationId, long createdById, String createdByName, String createdByNameEn,
            long salesRepId, String salesRepName, String salesRepNameEn, String salesRepPhone,
            Instant submittedAt, Long approvedById, String approvedByName, String approvedByNameEn,
            Instant approvedAt, String approvalNote, LocalDate quotationDate, String customerName,
            String customerAddress, String customerTaxId, String customerPhone, Long contactId,
            String contactName, String contactPhone, String contactEmail, String projectName,
            String deptCode, String unitCode, LocalDate offerDate, Integer depositPercent,
            String remainderMode, Integer creditDays, Integer validityDays, LocalDate validityDate,
            String customerNotes, String priceMode, String documentLanguage, BigDecimal subtotalAmount,
            BigDecimal vatAmount, BigDecimal grandTotal, String currency, boolean approverHasSignature,
            List<DealQuotationItemDto> items, Instant createdAt, Instant updatedAt) {
            this(id, number, ticketId, docStatus, revisionNo, parentQuotationId, createdById, createdByName,
                createdByNameEn, salesRepId, salesRepName, salesRepNameEn, salesRepPhone, submittedAt,
                approvedById, approvedByName, approvedByNameEn, approvedAt, approvalNote, quotationDate,
                customerName, customerAddress, customerTaxId, customerPhone, contactId, contactName,
                contactPhone, contactEmail, projectName, deptCode, unitCode, offerDate, depositPercent,
                remainderMode, creditDays, validityDays, validityDate,
                WastageCalculator.VALIDITY_MODE_DAYS, null,
                customerNotes, priceMode, documentLanguage, subtotalAmount, vatAmount, grandTotal, currency,
                approverHasSignature, items, createdAt, updatedAt);
        }
    }

    /**
     * Per-status counts for the caller's OWN list scope (the list page's tab labels
     * ทั้งหมด, รออนุมัติ, แก้, ยกเลิก carry counts). Same
     * scope rule as {@code GET /api/deal-quotations} (sales: own deals only), computed in ONE SQL
     * statement so the tabs never need a second full fetch. {@code needsRework} = DRAFT rows sent
     * back with a reason ({@code approvalNote}) OR revisions in progress ({@code parentQuotationId}),
     * exactly the {@code needsRework=true} filter's own definition. {@code approved} is the อนุมัติแล้ว
     * tab: {@code APPROVED} plus the later {@code ISSUED}/{@code SENT}/{@code ACCEPTED} statuses.
     */
    public record DealQuotationCountsDto(
        long all,
        long pendingApproval,
        long needsRework,
        long cancelled,
        long approved
    ) {}

    /**
     * {@code POST /api/deal-quotations/{id}/confirm-order}'s result (and its one-release alias
     * {@code …/promote-to-deal} — hence this record's name, kept so the wire shape
     * does not move): the deal's id (the SAME ticket the quotation always hung off — confirmation
     * never mints a second one), its summary AFTER confirmation (status {@code quotation_issued},
     * stage {@code ORDER_RECEIVED}, payment {@code CUSTOMER_CONFIRMED}), and the quotation itself. An
     * idempotent replay returns the same shape describing the current state.
     */
    public record PromoteToDealResultDto(
        long ticketId,
        th.co.glr.hr.ticket.TicketSummaryDto ticket,
        DealQuotationDto quotation
    ) {}

    /** {@link DealQuotationRequests.ItemInput}'s fields, plus what the server computed for it. */
    public record DealQuotationItemDto(
        long id,
        int seq,
        String locationLabel,
        Long catalogPriceId,
        String productCode,
        String brand,
        String model,
        String color,
        String texture,
        String sizeText,
        BigDecimal thicknessMm,
        BigDecimal sqmPerPiece,
        String quantityMode,
        BigDecimal areaSqm,
        Integer piecesInput,
        String wastageMode,
        BigDecimal wastageValue,
        Integer piecesPerBox,
        BigDecimal unitPrice,
        BigDecimal discountPct,
        String originCountry,
        Integer leadTimeMinDays,
        Integer leadTimeMaxDays,
        String itemNotes,
        // Server-computed (WastageCalculator) — never trusted from the client.
        BigDecimal piecesPerSqm,
        int piecesBeforeWastage,
        int piecesAfterWastage,
        int piecesFinal,
        Integer boxes,
        BigDecimal netUnitPrice,
        BigDecimal lineAmount,
        // Printed-line text (DealQuotationLines) — served here so the frontend never has to reimplement the
        // wastage/description phrasing. sizeLine and calculationLine are null on a PLAIN or ADJUSTMENT row, which has
        // no size and no wastage arithmetic to print.
        String descriptionLine,
        String sizeLine,
        String calculationLine,

        // ── quotation v3 ──────────────────────────────────
        /** "TILE" | "PLAIN" | "ADJUSTMENT". Never null on the wire — a stored NULL (every pre-V168 row) is normalised
         * to TILE on read, so the client never has to know about the default. */
        String lineType,
        /** The printed จำนวน for EVERY row type: piecesFinal for a TILE row, the rep's own quantity for PLAIN, and −1
         * for an ADJUSTMENT. Prefer this over piecesFinal, which is a TILE-only piece count and reads 0 on the other
         * two. */
        BigDecimal quantity,
        /** The printed หน่วย — "แผ่น" for a TILE row, the rep's own (JOB/Bags/Barrels/ชุด) for PLAIN, and null for an
         * ADJUSTMENT, which prints an EMPTY unit cell. */
        String unit,
        /** SPECIAL_SQM rows only — the ราคาพิเศษ the rep typed, in บาท per ตร.ม. INCLUDING VAT. */
        BigDecimal specialPriceSqm,
        /** ADJUSTMENT rows only — the percent, when the adjustment was entered as one. */
        BigDecimal adjustmentPct,
        /** ADJUSTMENT rows only — the "สั่งซื้อภายใน" date. */
        LocalDate adjustmentDeadline,
        /** SPECIAL_SQM rows only — "(ราคาพิเศษ 1,350 บาท/ตรม ราคารวมภาษีมูลค่าเพิ่ม)", the sub-line the owner's
         * documents carry under such a row. Null in every other mode. */
        String specialPriceLine,
        /**
         * ADJUSTMENT rows entered as a FLAT baht amount — the positive magnitude, mirroring
         * {@code ItemInput.adjustmentAmount}. Null on every other row, INCLUDING a percentage
         * adjustment (which round-trips through {@code adjustmentPct} instead), so exactly one of
         * the two is ever non-null and the "exactly one of percent / flat" rule is satisfied by
         * echoing what we returned.
         *
         * <p>Exists for the GET→PUT round-trip. A flat adjustment stores its
         * figure in {@code unit_price}/{@code amount} and has NO dedicated column, so without this
         * field the client could not hand the amount back and the PUT would 400 on "must be a
         * percent or an amount". Derived on read rather than stored — see V168's note on why a
         * duplicate column would only invite drift.
         */
        BigDecimal adjustmentAmount,

        // ── item pictures (V170) ───────────────────────────────────────────────────────
        /** Whether this item carries a picture. The BYTES are never inlined in this DTO — fetch them from #pictureUrl. */
        boolean hasPicture,
        /** "BELOW" (large, under the description lines) | "BESIDE" (small thumbnail at the right of the description
         * cell); null exactly when #hasPicture is false. */
        String picturePlacement,
        /** /api/deal-quotations/{id/items/{itemId}/picture} (same view access as the quotation itself), or null when
         * there is no picture. */
        String pictureUrl,
        /** V176 — the supplier-stated square metres per box (TILE rows; null when unknown).
         * OPTIONAL for an ENGLISH per-sqm quotation: WITH one,
         * {@code quantity} is {@code boxes × sqmPerBox} (2dp); WITHOUT one, it derives from
         * {@code piecesFinal × sqmPerPiece} instead (see {@code WastageCalculator#sqmQuantityFromPieces}
         * and {@code DealQuotationLines#tilePrint}). */
        BigDecimal sqmPerBox,
        /** "Sell loose pieces" (V182). {@code true} (the default, and
         * every pre-V182 row) prints/charges {@code piecesFinal} rounded UP to the next
         * {@code piecesPerBox} multiple. {@code false} sells the
         * wastage-adjusted piece count UNROUNDED — {@link #boxes} is then the full-box count and
         * {@code piecesFinal - boxes * piecesPerBox} (the frontend's own arithmetic, not a separate
         * wire field) is the loose-piece remainder. Never false together with an English
         * per-sqm price mode — see {@code DealQuotationService#requireBoxDataForPerSqm}. */
        boolean roundToFullBox,
        // ── Sales MAY edit a linked line's price, subject to CEO re-approval, rather than the
        // field being locked ──
        /** {@code true} when this TILE row is linked to a {@code pricing_decision_item} (i.e.
         * {@code sales.quotation_item.pricing_decision_item_id IS NOT NULL}) AND its currently
         * saved price — {@link #unitPrice}/{@link #discountPct} under NET, {@link
         * #specialPriceSqm} under SPECIAL_SQM, or {@link #netUnitPrice} under DIRECT_NET — or the
         * document's {@code priceMode} itself, no longer matches the CEO's ORIGINAL decision
         * (below). Recomputed fresh on every read (repository join, never a stored column) — see
         * {@link DealQuotationRepository#mapItemColumns}. Drives the editor's
         * "เปลี่ยนจากราคา CEO — ต้องให้ CEO อนุมัติ" marker; does NOT block the save (the dual
         * approval, reusing the SAME comparison, is what actually requires the CEO to re-approve
         * before ISSUE). Always {@code false} on a {@code DEAL_DIRECT} quotation and on any
         * {@code PRICING_REQUEST} row with no decision link (an unlinked TILE row is impossible
         * — extra rows are refused for this origin, see {@code DealQuotationService#update}). */
        boolean priceChangedFromCeo,
        /** The CEO's ORIGINAL pricing_decision_item.list_unit_price for this line — meaningful under NET mode, the
         * effective list price the CEO's discount applied to. Null for an unlinked row or a DEAL_DIRECT quotation. */
        BigDecimal ceoListUnitPrice,
        /** The CEO's ORIGINAL pricing_decision_item.discount_pct — meaningful under NET mode. Null for an unlinked row
         * or a DEAL_DIRECT quotation. */
        BigDecimal ceoDiscountPct,
        /** The CEO's ORIGINAL pricing_decision_item.special_price_sqm — meaningful under SPECIAL_SQM mode. Null for an
         * unlinked row or a DEAL_DIRECT quotation. */
        BigDecimal ceoSpecialPriceSqm,
        /** The CEO's ORIGINAL pricing_decision_item.direct_net_price — meaningful under DIRECT_NET mode. Null for an
         * unlinked row or a DEAL_DIRECT quotation. */
        BigDecimal ceoDirectNetPrice,
        /** The CEO's ORIGINAL pricing_decision_item.net_unit_price — the resulting net per แผ่น the CEO approved,
         * regardless of mode; what the editor's "ราคา CEO: ฿…" badge shows. */
        BigDecimal ceoNetUnitPrice,
        /** V192.2 — the list price (ราคาตั้ง) exactly as the rep
         * typed it: บาท per ตร.ม. INCLUDING VAT ({@code sales.quotation_item.list_price_sqm}).
         * {@link #unitPrice} is the per-แผ่น figure the server derived from it, and is what the
         * document prints. Null on a row whose list price was stated per แผ่น — every pre-V192.2 row,
         * every English-document row, every row created from a pricing request. Served so the
         * editor can show the rep the figure they typed rather than one recovered from
         * {@link #unitPrice}, which does not round-trip. */
        BigDecimal listPriceSqm,
        /** The same for DIRECT_NET mode's net price (ราคาสุทธิ): บาท per ตร.ม. INCLUDING VAT as typed
         * (sales.quotation_item.direct_net_price_sqm); #netUnitPrice is the per-แผ่น figure derived from it. Null in
         * every other mode and on every row whose net was stated per แผ่น. */
        BigDecimal directNetPriceSqm,
        /** This row's OWN price mode — "NET" | "SPECIAL_SQM" | "DIRECT_NET" — as stored in
         * {@code sales.quotation_item.price_mode} (V192.5).
         * Non-null ONLY on a TILE row of a document whose {@code priceMode} is {@code MIXED}; on
         * every other row it is null and the document's mode applies
         * ({@code WastageCalculator#rowPriceMode} is the one rule). */
        String priceMode,
        /** V194 — "IN_THAILAND" | "IN_TRANSIT" when this row came from a stock-flagged pricing-request
         * line (stock lines skip import, so they carry no import lead time);
         * null = สั่งนำเข้า. Accepted from the client on DEAL_DIRECT rows only; on every other row it is
         * stamped from the pricing-request item. */
        String stockSource,
        /** V232 — the approved quotation item this line reuses at its approved price (add-on orders only); null otherwise. */
        Long sourceQuotationItemId,
        /** V251 -- optional free-text note printed in parentheses after this item's import lead time; null when blank. */
        String leadTimeNote,
        /** #155 -- PLAIN rows only: "FREIGHT" | "CUTTING" | "OTHER", which decides the หมายเหตุ a Thai document with no
         * tile row prints (PlainKindNotes). Null on every older row: notes print as before. */
        String plainKind
    ) {
        /** The pre-V251 canonical shape (no #leadTimeNote) -- kept so every existing construction site compiles unchanged. */
        public DealQuotationItemDto(
            long id, int seq, String locationLabel, Long catalogPriceId, String productCode,
            String brand, String model, String color, String texture, String sizeText,
            BigDecimal thicknessMm, BigDecimal sqmPerPiece, String quantityMode, BigDecimal areaSqm,
            Integer piecesInput, String wastageMode, BigDecimal wastageValue, Integer piecesPerBox,
            BigDecimal unitPrice, BigDecimal discountPct, String originCountry,
            Integer leadTimeMinDays, Integer leadTimeMaxDays, String itemNotes,
            BigDecimal piecesPerSqm, int piecesBeforeWastage, int piecesAfterWastage, int piecesFinal,
            Integer boxes, BigDecimal netUnitPrice, BigDecimal lineAmount,
            String descriptionLine, String sizeLine, String calculationLine,
            String lineType, BigDecimal quantity, String unit, BigDecimal specialPriceSqm,
            BigDecimal adjustmentPct, LocalDate adjustmentDeadline, String specialPriceLine,
            BigDecimal adjustmentAmount, boolean hasPicture, String picturePlacement, String pictureUrl,
            BigDecimal sqmPerBox, boolean roundToFullBox, boolean priceChangedFromCeo,
            BigDecimal ceoListUnitPrice, BigDecimal ceoDiscountPct, BigDecimal ceoSpecialPriceSqm,
            BigDecimal ceoDirectNetPrice, BigDecimal ceoNetUnitPrice, BigDecimal listPriceSqm,
            BigDecimal directNetPriceSqm, String priceMode,
            String stockSource, Long sourceQuotationItemId) {
            this(id, seq, locationLabel, catalogPriceId, productCode, brand, model, color, texture, sizeText,
                thicknessMm, sqmPerPiece, quantityMode, areaSqm, piecesInput, wastageMode, wastageValue,
                piecesPerBox, unitPrice, discountPct, originCountry, leadTimeMinDays, leadTimeMaxDays, itemNotes,
                piecesPerSqm, piecesBeforeWastage, piecesAfterWastage, piecesFinal, boxes, netUnitPrice,
                lineAmount, descriptionLine, sizeLine, calculationLine, lineType, quantity, unit,
                specialPriceSqm, adjustmentPct, adjustmentDeadline, specialPriceLine, adjustmentAmount,
                hasPicture, picturePlacement, pictureUrl, sqmPerBox, roundToFullBox, priceChangedFromCeo,
                ceoListUnitPrice, ceoDiscountPct, ceoSpecialPriceSqm, ceoDirectNetPrice, ceoNetUnitPrice,
                listPriceSqm, directNetPriceSqm, priceMode, stockSource, sourceQuotationItemId, null, null);
        }


        /** The account view -- net unit price and line amount stay; every list-price / discount / CEO pricing field is emptied. */
        public DealQuotationItemDto withoutPriceInternals() {
            return new DealQuotationItemDto(id, seq, locationLabel, null, productCode, brand, model, color, texture, sizeText, thicknessMm, sqmPerPiece, quantityMode, areaSqm, piecesInput, wastageMode, wastageValue, piecesPerBox, null, null, originCountry, leadTimeMinDays, leadTimeMaxDays, itemNotes, piecesPerSqm, piecesBeforeWastage, piecesAfterWastage, piecesFinal, boxes, netUnitPrice, lineAmount, descriptionLine, sizeLine, null, lineType, quantity, unit, null, null, adjustmentDeadline, null, null, hasPicture, picturePlacement, pictureUrl, sqmPerBox, roundToFullBox, false, null, null, null, null, null, null, directNetPriceSqm, null, stockSource, sourceQuotationItemId, leadTimeNote, plainKind);
        }

        /** This item carrying value as its own #priceMode — the same appended-field device as #withSqmPerBox. Every
         * other copy method on this record passes it through, so the order they are chained in does not matter. */
        public DealQuotationItemDto withPriceMode(String value) {
            return new DealQuotationItemDto(id, seq, locationLabel, catalogPriceId, productCode, brand, model,
                color, texture, sizeText, thicknessMm, sqmPerPiece, quantityMode, areaSqm, piecesInput,
                wastageMode, wastageValue, piecesPerBox, unitPrice, discountPct, originCountry, leadTimeMinDays,
                leadTimeMaxDays, itemNotes, piecesPerSqm, piecesBeforeWastage, piecesAfterWastage, piecesFinal,
                boxes, netUnitPrice, lineAmount, descriptionLine, sizeLine, calculationLine, lineType, quantity,
                unit, specialPriceSqm, adjustmentPct, adjustmentDeadline, specialPriceLine, adjustmentAmount,
                hasPicture, picturePlacement, pictureUrl, sqmPerBox, roundToFullBox,
                priceChangedFromCeo, ceoListUnitPrice, ceoDiscountPct, ceoSpecialPriceSqm, ceoDirectNetPrice,
                ceoNetUnitPrice, listPriceSqm, directNetPriceSqm, value, stockSource, sourceQuotationItemId, leadTimeNote, plainKind);
        }

                /** The pre-V232 canonical shape (with #stockSource, no #sourceQuotationItemId) -- kept so every existing construction site compiles unchanged. */
        public DealQuotationItemDto(
            long id, int seq, String locationLabel, Long catalogPriceId, String productCode,
            String brand, String model, String color, String texture, String sizeText,
            BigDecimal thicknessMm, BigDecimal sqmPerPiece, String quantityMode, BigDecimal areaSqm,
            Integer piecesInput, String wastageMode, BigDecimal wastageValue, Integer piecesPerBox,
            BigDecimal unitPrice, BigDecimal discountPct, String originCountry,
            Integer leadTimeMinDays, Integer leadTimeMaxDays, String itemNotes,
            BigDecimal piecesPerSqm, int piecesBeforeWastage, int piecesAfterWastage, int piecesFinal,
            Integer boxes, BigDecimal netUnitPrice, BigDecimal lineAmount,
            String descriptionLine, String sizeLine, String calculationLine,
            String lineType, BigDecimal quantity, String unit, BigDecimal specialPriceSqm,
            BigDecimal adjustmentPct, LocalDate adjustmentDeadline, String specialPriceLine,
            BigDecimal adjustmentAmount, boolean hasPicture, String picturePlacement, String pictureUrl,
            BigDecimal sqmPerBox, boolean roundToFullBox, boolean priceChangedFromCeo,
            BigDecimal ceoListUnitPrice, BigDecimal ceoDiscountPct, BigDecimal ceoSpecialPriceSqm,
            BigDecimal ceoDirectNetPrice, BigDecimal ceoNetUnitPrice, BigDecimal listPriceSqm,
            BigDecimal directNetPriceSqm, String priceMode,
            String stockSource) {
            this(id, seq, locationLabel, catalogPriceId, productCode, brand, model, color, texture, sizeText,
                thicknessMm, sqmPerPiece, quantityMode, areaSqm, piecesInput, wastageMode, wastageValue,
                piecesPerBox, unitPrice, discountPct, originCountry, leadTimeMinDays, leadTimeMaxDays, itemNotes,
                piecesPerSqm, piecesBeforeWastage, piecesAfterWastage, piecesFinal, boxes, netUnitPrice,
                lineAmount, descriptionLine, sizeLine, calculationLine, lineType, quantity, unit,
                specialPriceSqm, adjustmentPct, adjustmentDeadline, specialPriceLine, adjustmentAmount,
                hasPicture, picturePlacement, pictureUrl, sqmPerBox, roundToFullBox, priceChangedFromCeo,
                ceoListUnitPrice, ceoDiscountPct, ceoSpecialPriceSqm, ceoDirectNetPrice, ceoNetUnitPrice,
                listPriceSqm, directNetPriceSqm, priceMode, stockSource, null);
        }

        /** The pre-stockSource canonical shape (58 components) -- stockSource null (import). */
        public DealQuotationItemDto(
            long id, int seq, String locationLabel, Long catalogPriceId, String productCode,
            String brand, String model, String color, String texture, String sizeText,
            BigDecimal thicknessMm, BigDecimal sqmPerPiece, String quantityMode, BigDecimal areaSqm,
            Integer piecesInput, String wastageMode, BigDecimal wastageValue, Integer piecesPerBox,
            BigDecimal unitPrice, BigDecimal discountPct, String originCountry,
            Integer leadTimeMinDays, Integer leadTimeMaxDays, String itemNotes,
            BigDecimal piecesPerSqm, int piecesBeforeWastage, int piecesAfterWastage, int piecesFinal,
            Integer boxes, BigDecimal netUnitPrice, BigDecimal lineAmount,
            String descriptionLine, String sizeLine, String calculationLine,
            String lineType, BigDecimal quantity, String unit, BigDecimal specialPriceSqm,
            BigDecimal adjustmentPct, LocalDate adjustmentDeadline, String specialPriceLine,
            BigDecimal adjustmentAmount, boolean hasPicture, String picturePlacement, String pictureUrl,
            BigDecimal sqmPerBox, boolean roundToFullBox, boolean priceChangedFromCeo,
            BigDecimal ceoListUnitPrice, BigDecimal ceoDiscountPct, BigDecimal ceoSpecialPriceSqm,
            BigDecimal ceoDirectNetPrice, BigDecimal ceoNetUnitPrice, BigDecimal listPriceSqm,
            BigDecimal directNetPriceSqm, String priceMode) {
            this(id, seq, locationLabel, catalogPriceId, productCode, brand, model, color, texture, sizeText,
                thicknessMm, sqmPerPiece, quantityMode, areaSqm, piecesInput, wastageMode, wastageValue,
                piecesPerBox, unitPrice, discountPct, originCountry, leadTimeMinDays, leadTimeMaxDays, itemNotes,
                piecesPerSqm, piecesBeforeWastage, piecesAfterWastage, piecesFinal, boxes, netUnitPrice,
                lineAmount, descriptionLine, sizeLine, calculationLine, lineType, quantity, unit,
                specialPriceSqm, adjustmentPct, adjustmentDeadline, specialPriceLine, adjustmentAmount,
                hasPicture, picturePlacement, pictureUrl, sqmPerBox, roundToFullBox, priceChangedFromCeo,
                ceoListUnitPrice, ceoDiscountPct, ceoSpecialPriceSqm, ceoDirectNetPrice, ceoNetUnitPrice,
                listPriceSqm, directNetPriceSqm, priceMode, null);
        }

        /** This item carrying {@code value} as its {@link #stockSource}. */
        public DealQuotationItemDto withStockSource(String value) {
            return new DealQuotationItemDto(id, seq, locationLabel, catalogPriceId, productCode, brand, model,
                color, texture, sizeText, thicknessMm, sqmPerPiece, quantityMode, areaSqm, piecesInput,
                wastageMode, wastageValue, piecesPerBox, unitPrice, discountPct, originCountry, leadTimeMinDays,
                leadTimeMaxDays, itemNotes, piecesPerSqm, piecesBeforeWastage, piecesAfterWastage, piecesFinal,
                boxes, netUnitPrice, lineAmount, descriptionLine, sizeLine, calculationLine, lineType, quantity,
                unit, specialPriceSqm, adjustmentPct, adjustmentDeadline, specialPriceLine, adjustmentAmount,
                hasPicture, picturePlacement, pictureUrl, sqmPerBox, roundToFullBox,
                priceChangedFromCeo, ceoListUnitPrice, ceoDiscountPct, ceoSpecialPriceSqm, ceoDirectNetPrice,
                ceoNetUnitPrice, listPriceSqm, directNetPriceSqm, priceMode, value, sourceQuotationItemId, leadTimeNote, plainKind);
        }

        /** This row carrying {@code value} as its {@link #leadTimeNote}, everything else unchanged. */
        public DealQuotationItemDto withLeadTimeNote(String value) {
            return new DealQuotationItemDto(id, seq, locationLabel, catalogPriceId, productCode, brand, model,
                color, texture, sizeText, thicknessMm, sqmPerPiece, quantityMode, areaSqm, piecesInput,
                wastageMode, wastageValue, piecesPerBox, unitPrice, discountPct, originCountry, leadTimeMinDays,
                leadTimeMaxDays, itemNotes, piecesPerSqm, piecesBeforeWastage, piecesAfterWastage, piecesFinal,
                boxes, netUnitPrice, lineAmount, descriptionLine, sizeLine, calculationLine, lineType, quantity,
                unit, specialPriceSqm, adjustmentPct, adjustmentDeadline, specialPriceLine, adjustmentAmount,
                hasPicture, picturePlacement, pictureUrl, sqmPerBox, roundToFullBox,
                priceChangedFromCeo, ceoListUnitPrice, ceoDiscountPct, ceoSpecialPriceSqm, ceoDirectNetPrice,
                ceoNetUnitPrice, listPriceSqm, directNetPriceSqm, priceMode, stockSource, sourceQuotationItemId, value, plainKind);
        }

        /** This row carrying {@code value} as its {@link #plainKind}, everything else unchanged. */
        public DealQuotationItemDto withPlainKind(String value) {
            return new DealQuotationItemDto(id, seq, locationLabel, catalogPriceId, productCode, brand, model,
                color, texture, sizeText, thicknessMm, sqmPerPiece, quantityMode, areaSqm, piecesInput,
                wastageMode, wastageValue, piecesPerBox, unitPrice, discountPct, originCountry, leadTimeMinDays,
                leadTimeMaxDays, itemNotes, piecesPerSqm, piecesBeforeWastage, piecesAfterWastage, piecesFinal,
                boxes, netUnitPrice, lineAmount, descriptionLine, sizeLine, calculationLine, lineType, quantity,
                unit, specialPriceSqm, adjustmentPct, adjustmentDeadline, specialPriceLine, adjustmentAmount,
                hasPicture, picturePlacement, pictureUrl, sqmPerBox, roundToFullBox,
                priceChangedFromCeo, ceoListUnitPrice, ceoDiscountPct, ceoSpecialPriceSqm, ceoDirectNetPrice,
                ceoNetUnitPrice, listPriceSqm, directNetPriceSqm, priceMode, stockSource, sourceQuotationItemId, leadTimeNote, value);
        }

        /** This row carrying {@code value} as its {@link #sourceQuotationItemId}, everything else unchanged. */
        public DealQuotationItemDto withSourceQuotationItemId(Long value) {
            return new DealQuotationItemDto(id, seq, locationLabel, catalogPriceId, productCode, brand, model,
                color, texture, sizeText, thicknessMm, sqmPerPiece, quantityMode, areaSqm, piecesInput,
                wastageMode, wastageValue, piecesPerBox, unitPrice, discountPct, originCountry, leadTimeMinDays,
                leadTimeMaxDays, itemNotes, piecesPerSqm, piecesBeforeWastage, piecesAfterWastage, piecesFinal,
                boxes, netUnitPrice, lineAmount, descriptionLine, sizeLine, calculationLine, lineType, quantity,
                unit, specialPriceSqm, adjustmentPct, adjustmentDeadline, specialPriceLine, adjustmentAmount,
                hasPicture, picturePlacement, pictureUrl, sqmPerBox, roundToFullBox,
                priceChangedFromCeo, ceoListUnitPrice, ceoDiscountPct, ceoSpecialPriceSqm, ceoDirectNetPrice,
                ceoNetUnitPrice, listPriceSqm, directNetPriceSqm, priceMode, stockSource, value, leadTimeNote, plainKind);
        }

        /** The canonical shape without the CEO-original/changed-flag fields — kept so every
         * existing construction site (tests, mostly) compiles unchanged. Defaults every CEO field
         * to false/null, correct for every DEAL_DIRECT fixture (none is linked to a pricing
         * decision). */
        public DealQuotationItemDto(
            long id, int seq, String locationLabel, Long catalogPriceId, String productCode,
            String brand, String model, String color, String texture, String sizeText,
            BigDecimal thicknessMm, BigDecimal sqmPerPiece, String quantityMode, BigDecimal areaSqm,
            Integer piecesInput, String wastageMode, BigDecimal wastageValue, Integer piecesPerBox,
            BigDecimal unitPrice, BigDecimal discountPct, String originCountry,
            Integer leadTimeMinDays, Integer leadTimeMaxDays, String itemNotes,
            BigDecimal piecesPerSqm, int piecesBeforeWastage, int piecesAfterWastage, int piecesFinal,
            Integer boxes, BigDecimal netUnitPrice, BigDecimal lineAmount,
            String descriptionLine, String sizeLine, String calculationLine,
            String lineType, BigDecimal quantity, String unit, BigDecimal specialPriceSqm,
            BigDecimal adjustmentPct, LocalDate adjustmentDeadline, String specialPriceLine,
            BigDecimal adjustmentAmount, boolean hasPicture, String picturePlacement, String pictureUrl,
            BigDecimal sqmPerBox, boolean roundToFullBox) {
            this(id, seq, locationLabel, catalogPriceId, productCode, brand, model, color, texture, sizeText,
                thicknessMm, sqmPerPiece, quantityMode, areaSqm, piecesInput, wastageMode, wastageValue,
                piecesPerBox, unitPrice, discountPct, originCountry, leadTimeMinDays, leadTimeMaxDays, itemNotes,
                piecesPerSqm, piecesBeforeWastage, piecesAfterWastage, piecesFinal, boxes, netUnitPrice,
                lineAmount, descriptionLine, sizeLine, calculationLine, lineType, quantity, unit,
                specialPriceSqm, adjustmentPct, adjustmentDeadline, specialPriceLine, adjustmentAmount,
                hasPicture, picturePlacement, pictureUrl, sqmPerBox, roundToFullBox,
                false, null, null, null, null, null, null, null, null);
        }

        /** The pre-V176 canonical shape (no {@link #sqmPerBox}). */
        public DealQuotationItemDto(
            long id, int seq, String locationLabel, Long catalogPriceId, String productCode,
            String brand, String model, String color, String texture, String sizeText,
            BigDecimal thicknessMm, BigDecimal sqmPerPiece, String quantityMode, BigDecimal areaSqm,
            Integer piecesInput, String wastageMode, BigDecimal wastageValue, Integer piecesPerBox,
            BigDecimal unitPrice, BigDecimal discountPct, String originCountry,
            Integer leadTimeMinDays, Integer leadTimeMaxDays, String itemNotes,
            BigDecimal piecesPerSqm, int piecesBeforeWastage, int piecesAfterWastage, int piecesFinal,
            Integer boxes, BigDecimal netUnitPrice, BigDecimal lineAmount,
            String descriptionLine, String sizeLine, String calculationLine,
            String lineType, BigDecimal quantity, String unit, BigDecimal specialPriceSqm,
            BigDecimal adjustmentPct, LocalDate adjustmentDeadline, String specialPriceLine,
            BigDecimal adjustmentAmount, boolean hasPicture, String picturePlacement, String pictureUrl) {
            this(id, seq, locationLabel, catalogPriceId, productCode, brand, model, color, texture, sizeText,
                thicknessMm, sqmPerPiece, quantityMode, areaSqm, piecesInput, wastageMode, wastageValue,
                piecesPerBox, unitPrice, discountPct, originCountry, leadTimeMinDays, leadTimeMaxDays, itemNotes,
                piecesPerSqm, piecesBeforeWastage, piecesAfterWastage, piecesFinal, boxes, netUnitPrice,
                lineAmount, descriptionLine, sizeLine, calculationLine, lineType, quantity, unit,
                specialPriceSqm, adjustmentPct, adjustmentDeadline, specialPriceLine, adjustmentAmount,
                hasPicture, picturePlacement, pictureUrl, null, true);
        }

        /** The shape without a picture. Kept so existing call sites (the calculate-line
         * preview and many test fixtures) compile unchanged; same device as
         * {@code DealQuotationRequests.ItemInput}'s legacy constructor. */
        public DealQuotationItemDto(
            long id, int seq, String locationLabel, Long catalogPriceId, String productCode,
            String brand, String model, String color, String texture, String sizeText,
            BigDecimal thicknessMm, BigDecimal sqmPerPiece, String quantityMode, BigDecimal areaSqm,
            Integer piecesInput, String wastageMode, BigDecimal wastageValue, Integer piecesPerBox,
            BigDecimal unitPrice, BigDecimal discountPct, String originCountry,
            Integer leadTimeMinDays, Integer leadTimeMaxDays, String itemNotes,
            BigDecimal piecesPerSqm, int piecesBeforeWastage, int piecesAfterWastage, int piecesFinal,
            Integer boxes, BigDecimal netUnitPrice, BigDecimal lineAmount,
            String descriptionLine, String sizeLine, String calculationLine,
            String lineType, BigDecimal quantity, String unit, BigDecimal specialPriceSqm,
            BigDecimal adjustmentPct, LocalDate adjustmentDeadline, String specialPriceLine,
            BigDecimal adjustmentAmount) {
            this(id, seq, locationLabel, catalogPriceId, productCode, brand, model, color, texture, sizeText,
                thicknessMm, sqmPerPiece, quantityMode, areaSqm, piecesInput, wastageMode, wastageValue,
                piecesPerBox, unitPrice, discountPct, originCountry, leadTimeMinDays, leadTimeMaxDays, itemNotes,
                piecesPerSqm, piecesBeforeWastage, piecesAfterWastage, piecesFinal, boxes, netUnitPrice,
                lineAmount, descriptionLine, sizeLine, calculationLine, lineType, quantity, unit,
                specialPriceSqm, adjustmentPct, adjustmentDeadline, specialPriceLine, adjustmentAmount,
                false, null, null, null, true);
        }

        /** This item carrying {@code value} as its {@link #sqmPerBox} (repository/preview paths). */
        public DealQuotationItemDto withSqmPerBox(BigDecimal value) {
            return new DealQuotationItemDto(id, seq, locationLabel, catalogPriceId, productCode, brand, model,
                color, texture, sizeText, thicknessMm, sqmPerPiece, quantityMode, areaSqm, piecesInput,
                wastageMode, wastageValue, piecesPerBox, unitPrice, discountPct, originCountry, leadTimeMinDays,
                leadTimeMaxDays, itemNotes, piecesPerSqm, piecesBeforeWastage, piecesAfterWastage, piecesFinal,
                boxes, netUnitPrice, lineAmount, descriptionLine, sizeLine, calculationLine, lineType, quantity,
                unit, specialPriceSqm, adjustmentPct, adjustmentDeadline, specialPriceLine, adjustmentAmount,
                hasPicture, picturePlacement, pictureUrl, value, roundToFullBox,
                priceChangedFromCeo, ceoListUnitPrice, ceoDiscountPct, ceoSpecialPriceSqm, ceoDirectNetPrice,
                ceoNetUnitPrice, listPriceSqm, directNetPriceSqm, priceMode, stockSource, sourceQuotationItemId, leadTimeNote, plainKind);
        }

        /** This item carrying value as its #roundToFullBox — same device as #withSqmPerBox, for the same reason (both
         * are appended fields written after the shorter legacy constructor most call sites still build from). */
        public DealQuotationItemDto withRoundToFullBox(boolean value) {
            return new DealQuotationItemDto(id, seq, locationLabel, catalogPriceId, productCode, brand, model,
                color, texture, sizeText, thicknessMm, sqmPerPiece, quantityMode, areaSqm, piecesInput,
                wastageMode, wastageValue, piecesPerBox, unitPrice, discountPct, originCountry, leadTimeMinDays,
                leadTimeMaxDays, itemNotes, piecesPerSqm, piecesBeforeWastage, piecesAfterWastage, piecesFinal,
                boxes, netUnitPrice, lineAmount, descriptionLine, sizeLine, calculationLine, lineType, quantity,
                unit, specialPriceSqm, adjustmentPct, adjustmentDeadline, specialPriceLine, adjustmentAmount,
                hasPicture, picturePlacement, pictureUrl, sqmPerBox, value,
                priceChangedFromCeo, ceoListUnitPrice, ceoDiscountPct, ceoSpecialPriceSqm, ceoDirectNetPrice,
                ceoNetUnitPrice, listPriceSqm, directNetPriceSqm, priceMode, stockSource, sourceQuotationItemId, leadTimeNote, plainKind);
        }

        /** This item carrying the CEO-comparison fields — same device as
         * {@link #withSqmPerBox}/{@link #withRoundToFullBox} (appended fields written after the
         * shorter legacy constructors most call sites still build from). */
        public DealQuotationItemDto withCeoComparison(boolean changed, BigDecimal listUnitPrice,
                BigDecimal discountPct2, BigDecimal specialPriceSqm2, BigDecimal directNetPrice, BigDecimal netUnitPrice2) {
            return new DealQuotationItemDto(id, seq, locationLabel, catalogPriceId, productCode, brand, model,
                color, texture, sizeText, thicknessMm, sqmPerPiece, quantityMode, areaSqm, piecesInput,
                wastageMode, wastageValue, piecesPerBox, unitPrice, discountPct, originCountry, leadTimeMinDays,
                leadTimeMaxDays, itemNotes, piecesPerSqm, piecesBeforeWastage, piecesAfterWastage, piecesFinal,
                boxes, netUnitPrice, lineAmount, descriptionLine, sizeLine, calculationLine, lineType, quantity,
                unit, specialPriceSqm, adjustmentPct, adjustmentDeadline, specialPriceLine, adjustmentAmount,
                hasPicture, picturePlacement, pictureUrl, sqmPerBox, roundToFullBox,
                changed, listUnitPrice, discountPct2, specialPriceSqm2, directNetPrice, netUnitPrice2,
                listPriceSqm, directNetPriceSqm, priceMode, stockSource, sourceQuotationItemId, leadTimeNote, plainKind);
        }

        /** This item carrying the per-ตร.ม. prices as the rep typed them (V192.2) — the same
         * appended-field device as {@link #withSqmPerBox}, for the repository read path and the
         * calculate-line preview. Every other copy method on this record passes both through, so
         * the order they are chained in does not matter. */
        public DealQuotationItemDto withPerSqmPrices(BigDecimal list, BigDecimal directNet) {
            return new DealQuotationItemDto(id, seq, locationLabel, catalogPriceId, productCode, brand, model,
                color, texture, sizeText, thicknessMm, sqmPerPiece, quantityMode, areaSqm, piecesInput,
                wastageMode, wastageValue, piecesPerBox, unitPrice, discountPct, originCountry, leadTimeMinDays,
                leadTimeMaxDays, itemNotes, piecesPerSqm, piecesBeforeWastage, piecesAfterWastage, piecesFinal,
                boxes, netUnitPrice, lineAmount, descriptionLine, sizeLine, calculationLine, lineType, quantity,
                unit, specialPriceSqm, adjustmentPct, adjustmentDeadline, specialPriceLine, adjustmentAmount,
                hasPicture, picturePlacement, pictureUrl, sqmPerBox, roundToFullBox,
                priceChangedFromCeo, ceoListUnitPrice, ceoDiscountPct, ceoSpecialPriceSqm, ceoDirectNetPrice,
                ceoNetUnitPrice, list, directNet, priceMode, stockSource, sourceQuotationItemId, leadTimeNote, plainKind);
        }

        /** This item with its picture fields set from the stored link (repository read path). */
        public DealQuotationItemDto withPicture(long quotationId, String placement) {
            boolean has = placement != null;
            return new DealQuotationItemDto(id, seq, locationLabel, catalogPriceId, productCode, brand, model,
                color, texture, sizeText, thicknessMm, sqmPerPiece, quantityMode, areaSqm, piecesInput,
                wastageMode, wastageValue, piecesPerBox, unitPrice, discountPct, originCountry, leadTimeMinDays,
                leadTimeMaxDays, itemNotes, piecesPerSqm, piecesBeforeWastage, piecesAfterWastage, piecesFinal,
                boxes, netUnitPrice, lineAmount, descriptionLine, sizeLine, calculationLine, lineType, quantity,
                unit, specialPriceSqm, adjustmentPct, adjustmentDeadline, specialPriceLine, adjustmentAmount,
                has, has ? placement : null,
                has ? "/api/deal-quotations/" + quotationId + "/items/" + id + "/picture" : null, sqmPerBox,
                roundToFullBox,
                priceChangedFromCeo, ceoListUnitPrice, ceoDiscountPct, ceoSpecialPriceSqm, ceoDirectNetPrice,
                ceoNetUnitPrice, listPriceSqm, directNetPriceSqm, priceMode, stockSource, sourceQuotationItemId, leadTimeNote, plainKind);
        }
    }

    /**
     * One เอกสารแนบ of a quotation, as {@code GET /api/deal-quotations/{id}/attachments} lists it.
     * The bytes are never on this record. Only the file endpoint serves them.
     *
     * <p>{@code quotationId} and {@code quotationNumber} name the quotation the file is STORED on.
     * When a revision lists a file stored on an earlier document of its chain, they name that
     * earlier document and {@code inherited} is true. Such a file can be read from the revision
     * and removed only from the document it is on. {@code uploadedById} and {@code uploadedByName}
     * are null once that employee row is gone.
     */
    public record DealQuotationAttachmentDto(
        long id,
        long quotationId,
        String quotationNumber,
        String fileName,
        String mimeType,
        Long fileSize,
        Long uploadedById,
        String uploadedByName,
        Instant uploadedAt,
        boolean inherited
    ) {}

    /** One line an add-on order may reuse at its approved price. {@code item} (unwrapped) carries the approved fields and
     * {@code sourceQuotationItemId}; the rep supplies only the quantity. */
    public record ReusableApprovedItemDto(
        long quotationId, String quotationNumber, String orderCode, String descriptionLine, BigDecimal netUnitPrice,
        String documentPriceMode, String documentLanguage, String currency,
        @com.fasterxml.jackson.annotation.JsonUnwrapped DealQuotationRequests.ItemInput item) {}

    /** {@code GET /api/tickets/{id}/reusable-approved-items}. */
    public record ReusableApprovedItemsDto(Integer sourceDepositPercent, SourceTermsDto sourceTerms,
                                           List<ReusableApprovedItemDto> items) {}

    /** The first order's commercial terms an add-on must keep for instant approval. */
    public record SourceTermsDto(Integer depositPercent, String remainderMode, Integer creditDays, String fullPaymentTerm,
                                String depositKind) {}
}
