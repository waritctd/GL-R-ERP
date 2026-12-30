package th.co.glr.hr.pricingrequest;

import com.fasterxml.jackson.core.JsonProcessingException;
import th.co.glr.hr.ticket.DealOwnership;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;
import th.co.glr.hr.attachment.FileStorageService;
import th.co.glr.hr.auth.UserPrincipal;
import th.co.glr.hr.common.ApiException;
import th.co.glr.hr.customer.ContactDto;
import th.co.glr.hr.customer.ContactRepository;
import th.co.glr.hr.dealquotation.WastageCalculator;
import th.co.glr.hr.factoryquote.FactoryQuoteCarryForward;
import th.co.glr.hr.factoryquote.FactoryQuoteDtos.FactoryQuoteDto;
import th.co.glr.hr.factoryquote.FactoryQuoteStatus;
import th.co.glr.hr.notification.DealNoticeText;
import th.co.glr.hr.notification.NotificationRepository;
import th.co.glr.hr.pricingrequest.PricingRequestDtos.PricingRequestAttachmentDto;
import th.co.glr.hr.pricingrequest.PricingRequestDtos.PricingRequestDetailDto;
import th.co.glr.hr.pricingrequest.PricingRequestDtos.PricingRequestItemDto;
import th.co.glr.hr.pricingrequest.PricingRequestDtos.PricingRequestSummaryDto;
import th.co.glr.hr.pricingrequest.PricingRequestRequests.CancelPricingRequestRequest;
import th.co.glr.hr.pricingrequest.PricingRequestRequests.CreatePricingRequestRequest;
import th.co.glr.hr.pricingrequest.PricingRequestRequests.CustomerChangeRevisionRequest;
import th.co.glr.hr.pricingrequest.PricingRequestRequests.PricingRequestItemRequest;
import th.co.glr.hr.pricingrequest.PricingRequestRequests.SetItemFactoryRequest;
import th.co.glr.hr.pricingrequest.PricingRequestRequests.UpdatePricingRequestItemsRequest;
import th.co.glr.hr.pricingrequest.PricingRequestRequests.UpdatePricingRequestAttachmentRequest;
import th.co.glr.hr.pricingrequest.PricingRequestRequests.UpdatePricingRequestRequest;
import th.co.glr.hr.ticket.DealLifecycle;
import th.co.glr.hr.ticket.TicketRepository;
import th.co.glr.hr.ticket.TicketSummaryDto;

/** Workflow + authz for the PricingRequest aggregate: createDraft, get, listForTicket, list (the Import queue),
 * updateDraft, submit, pickup, cancel, plus the internal #cancelOpenForTicket cascade invoked by TicketService
 * when a deal reaches a terminal lifecycle state. */
@Service
public class PricingRequestService {
    private static final Logger log = LoggerFactory.getLogger(PricingRequestService.class);

    // Duplicated from th.co.glr.hr.ticket.TicketService's role sets on purpose: TicketService keeps its own copies
    // private, and this is a distinct aggregate's authz, not a side door into ticket workflow rules. Keep the two
    // lists in sync by inspection, not by sharing a mutable reference.
    private static final Set<String> SALES_ROLES  = Set.of("sales");
    private static final Set<String> IMPORT_ROLES = Set.of("import");
    /** Line sources (V194). null = สั่งนำเข้า. */
    public static final String STOCK_IN_THAILAND = "IN_THAILAND";
    // Mirrors TicketService.VIEWER_ROLES: who may read a pricing request at all. sales_manager stays read-only
    // oversight here too — never add it to SALES_ROLES/IMPORT_ROLES.
    private static final Set<String> VIEWER_ROLES =
        Set.of("sales", "import", "ceo", "sales_manager");
    /** Bounded retry count for {@link #cancelOpenForTicket}'s per-row compare-and-set. */
    private static final int CANCEL_MAX_ATTEMPTS = 3;
    /** Statuses in which Import may name the factory on a line Sales left blank (#setItemFactory). Deliberately
     * IDENTICAL to FactoryQuoteService.DRAFT_STATUSES — the window in which the factory-email step can still be
     * run is exactly the window in which its missing input can still be supplied. */
    private static final Set<String> FACTORY_ROUTING_STATUSES = Set.of(
        PricingRequestStatus.IMPORT_REVIEWING,
        PricingRequestStatus.AWAITING_FACTORY_RESPONSE);
    /** Statuses in which Sales may upload/delete a Pricing Request attachment (V69, review remediation COMMIT 4). A
     * DRAFT is the rep's own scratchpad. V140 narrowed this from {DRAFT, MORE_INFO_REQUIRED} to {DRAFT} — a
     * consequence of removing the ขอข้อมูลเพิ่มเติม round-trip, not a separate decision. */
    private static final Set<String> ATTACHMENT_EDITABLE_STATUSES =
        Set.of(PricingRequestStatus.DRAFT);

    private final PricingRequestRepository requests;
    private final TicketRepository tickets;
    private final NotificationRepository notifications;
    private final ObjectMapper objectMapper;
    private final ContactRepository contacts;
    private final FileStorageService fileStorage;
    private final FactoryQuoteCarryForward factoryQuoteCarryForward;

    public PricingRequestService(PricingRequestRepository requests, TicketRepository tickets,
                                 NotificationRepository notifications, ObjectMapper objectMapper,
                                 ContactRepository contacts, FileStorageService fileStorage,
                                 FactoryQuoteCarryForward factoryQuoteCarryForward) {
        this.requests      = requests;
        this.tickets       = tickets;
        this.notifications = notifications;
        this.objectMapper  = objectMapper;
        this.contacts      = contacts;
        this.fileStorage   = fileStorage;
        this.factoryQuoteCarryForward = factoryQuoteCarryForward;
    }

    @Transactional
    public PricingRequestDetailDto createDraft(Long ticketId, CreatePricingRequestRequest request, UserPrincipal actor) {
        requireRole(actor, SALES_ROLES);
        // ticketId null = a request raised before its job is known (V283); #link ties it on later.
        TicketSummaryDto ticket = ticketId == null ? null : requireTicket(ticketId);
        if (ticket != null && !canActOnDeal(ticket, actor)) {
            throw new ApiException(HttpStatus.FORBIDDEN, "ไม่มีสิทธิ์เข้าถึงรายการนี้");
        }
        // Whose request it is (requested_by): the caller, or, for Sales Support raising one with no job, the rep named.
        long ownerId = requestOwner(ticketId, request.ownerEmployeeId(), actor);
        String clientRequestId = validateClientRequestId(request.clientRequestId());
        PricingRequestSummaryDto existing = existingForClientRequest(ownerId, clientRequestId);
        if (existing != null) {
            return detail(requireSameTicket(existing, ticketId).id());
        }
        requireActive(ticket);
        requireOrderNotConfirmed(ticket);
        if (ticketId == null && request.partyId() != null) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "เลือกผู้รับเหมาได้เมื่อระบุงานแล้วเท่านั้น");
        }
        // A deal that already has a direct quotation may ask for a price too (owner ruling 2026-12-14, request
        // #129): that quotation stays usable while the request runs, the quotation made from the request replaces it
        // when approved (DealQuotationRepository#supersedeOtherLiveOnTicket), and confirming the order from it
        // cancels the request (#cancelOpenForTicket, ORDER_CONFIRMED). The reverse stays refused: no NEW direct
        // quotation while a request is live (DirectQuotationLocks#requireNoLivePricingRequest).
        // Validate BEFORE persisting — an unvalidated value hits a CHECK constraint in the repository and fails closed
        // (500), same reasoning as TicketService.create's Priority guard.
        validateRecipient(request.recipientType());
        validateItems(request.items());
        validateCurrency(request.targetCurrency());
        validateRecipientIdentifiable(request.recipientContactId(), request.recipientLabel());
        if (ticketId != null) {
            validateParty(ticketId, request.partyId(), request.recipientType());
        }
        validateRecipientContactBelongsToCustomer(request.recipientContactId(), ticket, request.partyId());
        validateSourceItemsBelongToTicket(ticketId, request.items());
        validateHeaderTerms(request.paymentTermMode(), request.creditDays(),
            request.printedByDisplayId(), request.salesRepDisplayId());
        // V185 (direct-deal-form parity): derive requestedQty/requestedQtySqm/requestedUnit/ requestedUnitBasis and
        // the wastage audit columns from the item's own tile fields — see #resolveItems' own Javadoc.
        request = withResolvedItems(request, resolveItems(request.items()));

        String requestCode = requests.nextRequestCode();
        long id = requests.create(ticketId, requestCode, request, ownerId);
        if (id == 0L) {
            existing = existingForClientRequest(ownerId, clientRequestId);
            if (existing != null) {
                return detail(requireSameTicket(existing, ticketId).id());
            }
            throw new ApiException(HttpStatus.CONFLICT, "clientRequestId นี้ถูกใช้ไปแล้ว");
        }
        requests.addEvent(id, ticketId, actor.id(), actor.name(),
            PricingRequestEventKind.PRICING_REQUEST_CREATED, null, PricingRequestStatus.DRAFT, null, null);
        // Deliberately no notification, no ticket status change, no sales_stage change, no ticket_item write — a draft
        // is the rep's private scratchpad until submit().
        return detail(id);
    }

    public PricingRequestDetailDto get(long id, UserPrincipal actor) {
        requireViewable(id, actor);
        return detail(id);
    }

    public List<PricingRequestSummaryDto> listForTicket(long ticketId, UserPrincipal actor) {
        boolean reader = isOversightReader(actor);
        if (!reader) {
            requireRole(actor, VIEWER_ROLES);
        }
        TicketSummaryDto ticket = requireTicket(ticketId);
        if ("sales".equals(actor.role()) && !reader && !(DealOwnership.isOwnerOrKeyer(ticket, actor.id()) || tickets.holdsAllSalesDocumentsGrant(actor))) {
            throw new ApiException(HttpStatus.FORBIDDEN, "ไม่มีสิทธิ์เข้าถึงรายการนี้");
        }
        // Separate read path from findSummaries/list — must apply the same DRAFT privacy rule so a request that's
        // still a draft never leaks through the per-ticket view either (e.g. to import/account before the rep submits
        // it).
        return requests.findByTicket(ticketId).stream()
            .filter(summary -> !PricingRequestStatus.DRAFT.equals(summary.status()) || canSeeDraft(actor, summary))
            .toList();
    }

    public List<PricingRequestSummaryDto> list(String status, Long assignedImportId,
                                               boolean activeDealsOnly, UserPrincipal actor) {
        boolean reader = isOversightReader(actor);
        if (!reader) {
            requireRole(actor, VIEWER_ROLES);
        }
        if (status != null && !PricingRequestStatus.isValid(status)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ไม่รองรับสถานะ '" + status + "'");
        }
        // a MANAGE_ALL_SALES_DOCUMENTS holder acts as owner of every deal: all requests, drafts included
        boolean holder = tickets.holdsAllSalesDocumentsGrant(actor);
        Long createdByFilter = "sales".equals(actor.role()) && !holder && !reader ? actor.id() : null;
        boolean draftOversight = "ceo".equals(actor.role()) || "sales_manager".equals(actor.role()) || holder || reader;
        return requests.findSummaries(status, assignedImportId, createdByFilter, activeDealsOnly,
            draftOversight, actor.id());
    }

    @Transactional
    public PricingRequestDetailDto updateDraft(long id, UpdatePricingRequestRequest request, UserPrincipal actor) {
        requireRole(actor, SALES_ROLES);
        PricingRequestSummaryDto summary = requireViewable(id, actor);
        if (!(DealOwnership.isOwnerOrKeyer(summary.ticketCreatedById(), summary.ticketKeyedById(), actor.id()) || tickets.holdsAllSalesDocumentsGrant(actor))) {
            throw new ApiException(HttpStatus.FORBIDDEN, "ไม่มีสิทธิ์เข้าถึงรายการนี้");
        }
        if (!PricingRequestStatus.DRAFT.equals(summary.status())) {
            throw new ApiException(HttpStatus.CONFLICT,
                "ต้องเป็นคำขอราคาที่อยู่ในสถานะ 'DRAFT' เท่านั้น (สถานะปัจจุบัน: '" + summary.status() + "')");
        }
        TicketSummaryDto ticket = ticketOrNull(summary);
        requireActive(ticket);

        // PricingRequestRepository.updateDraft is now a FULL REPLACEMENT of the draft's editable fields: the request
        // represents the complete new state, not a sparse patch, so every editable field is validated unconditionally
        // here, the same way createDraft validates its payload.
        if (request.recipientType() == null || request.recipientType().isBlank()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "recipientType ต้องไม่เว้นว่าง");
        }
        validateRecipient(request.recipientType());
        // createCustomerChangeRevision refuses a revision child whose recipientType differs from
        // its parent's, but that guard alone was reachable sideways: this method could still
        // repoint an already-created child's recipientType via a plain PUT. A revision child is
        // identified by parentPricingRequestId being non-null (set exactly once, at creation, by
        // PricingRequestRepository.createCustomerChangeRevision, and never cleared or reassigned).
        // The comparison is against the ROW'S OWN persisted recipientType rather than a fresh
        // parent lookup: the creation-time guard already makes "child's recipientType == parent's"
        // an invariant, so the row's current value stands in for the parent's without an extra query.
        //
        // A ROOT pricing request (parentPricingRequestId == null) is deliberately EXEMPT: fixing a
        // mistaken recipient before the request has ever been submitted is legitimate, and safe
        // because updateDraft only reaches a DRAFT row (checked above), and
        // PricingRequestStatus.ALLOWED has no DRAFT -> SUPERSEDED edge (DRAFT only goes to
        // SUBMITTED/CANCELLED) — so a DRAFT root cannot have spawned a revision child or own any
        // downstream quotation. There is nothing yet for a recipient change to orphan.
        // A request for one contractor (V281) keeps that contractor's role too.
        if (summary.parentPricingRequestId() != null || summary.partyId() != null) {
            requireUnchangedRecipientType(request.recipientType(), summary.recipientType());
        }
        validateRecipientIdentifiable(request.recipientContactId(), request.recipientLabel());
        validateRecipientContactBelongsToCustomer(request.recipientContactId(), ticket, summary.partyId());
        validateCurrency(request.targetCurrency());
        validateHeaderTerms(request.paymentTermMode(), request.creditDays(),
            request.printedByDisplayId(), request.salesRepDisplayId());
        if (request.items() != null) {
            validateItems(request.items());
            validateSourceItemsBelongToTicket(summary.ticketId(), request.items());
            // V185 — see createDraft's identical comment.
            request = withResolvedItems(request, resolveItems(request.items()));
        }

        boolean updated = requests.updateDraft(id, request);
        if (!updated) {
            throw new ApiException(HttpStatus.CONFLICT, "คำขอราคาถูกแก้ไขโดยผู้ใช้อื่น กรุณาโหลดข้อมูลใหม่แล้วลองอีกครั้ง");
        }
        requests.addEvent(id, summary.ticketId(), actor.id(), actor.name(),
            PricingRequestEventKind.PRICING_REQUEST_UPDATED, PricingRequestStatus.DRAFT, PricingRequestStatus.DRAFT,
            null, null);
        return detail(id);
    }

    @Transactional
    public PricingRequestDetailDto submit(long id, UserPrincipal actor) {
        requireRole(actor, SALES_ROLES);
        PricingRequestSummaryDto summary = requireViewable(id, actor);
        if (!(DealOwnership.isOwnerOrKeyer(summary.ticketCreatedById(), summary.ticketKeyedById(), actor.id()) || tickets.holdsAllSalesDocumentsGrant(actor))) {
            throw new ApiException(HttpStatus.FORBIDDEN, "ไม่มีสิทธิ์เข้าถึงรายการนี้");
        }
        if (!PricingRequestStatus.DRAFT.equals(summary.status())) {
            throw new ApiException(HttpStatus.CONFLICT,
                "ต้องเป็นคำขอราคาที่อยู่ในสถานะ 'DRAFT' เท่านั้น (สถานะปัจจุบัน: '" + summary.status() + "')");
        }
        TicketSummaryDto ticket = ticketOrNull(summary);
        requireActive(ticket);
        requireOrderNotConfirmed(ticket);

        List<PricingRequestItemDto> items = requests.findItems(id);
        if (items.isEmpty()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ต้องมีรายการสินค้าอย่างน้อย 1 รายการก่อนส่งคำขอราคา");
        }
        List<Long> unresolvableCatalogItems = requests.findUnresolvableCatalogItemIds(id);
        if (!unresolvableCatalogItems.isEmpty()) {
            throw new ApiException(HttpStatus.UNPROCESSABLE_CONTENT,
                "ไม่พบสินค้าใน price catalog ที่ active สำหรับรายการ: " + unresolvableCatalogItems);
        }
        requests.snapshotCatalogSelections(id);
        // A thickness Sales typed stays on the item: the shared catalogue is never written from an
        // unreviewed entry. LandedCostCalculator#resolveThicknessMm falls back to it.
        items = requests.findItems(id);
        // A line is NOT required to carry a catalog snapshot: the catalogue must not be mandatory,
        // because a คำขอราคา exists to ask Import to price a product that is NOT in the catalogue
        // yet. A free-text line may be submitted with a null catalog snapshot, and Import quotes
        // it from scratch.
        //
        // What still protects the money path, so this is a narrowing rather than a hole:
        //   - findUnresolvableCatalogItemIds above (kept) still rejects a DANGLING reference — an
        //     item whose product_id points at a missing or non-ACTIVE price. That is a data fault,
        //     not a new product, and is a different thing from having no reference at all.
        //   - FactoryQuoteService.groupByFactory 422s ("ยังไม่ได้ระบุโรงงาน") if a line reaches the
        //     factory-email step with neither a resolved nor a free-text factory, so a line with no
        //     routable factory is still stopped — just later, and only when it actually matters.
        //   - Downstream reads already tolerate a null snapshot: FactoryQuoteService and
        //     PricingCostingService both resolve the factory via
        //     firstText(resolvedFactoryName, factory), and resolvedFactoryId is collected with
        //     filter(nonNull)...orElse(null).
        // The trade-off is real and deliberate: an item submitted this way carries NO preliminary
        // base price, so Import receives it un-anchored.
        if (summary.recipientContactId() == null
                && (summary.recipientLabel() == null || summary.recipientLabel().isBlank())) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ต้องระบุผู้รับคำขอราคา");
        }
        // Re-check against the PERSISTED recipientContactId, not a request payload — submit() takes no body, so this
        // is the only re-validation point.
        validateRecipientContactBelongsToCustomer(summary.recipientContactId(), ticket, summary.partyId());
        if (summary.requiredDate() != null && summary.requiredDate().isBefore(LocalDate.now(java.time.ZoneId.of("Asia/Bangkok")))) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "วันที่ต้องการต้องไม่ใช่วันที่ผ่านมาแล้ว");
        }
        // Re-check item identity against the PERSISTED items, not the createDraft/updateDraft payload that produced
        // them — validateItems only runs before a write, so a draft created before that rule existed must still be
        // blocked here, at the one point before a request becomes visible to Import.
        Set<Long> seenSourceItemIds = new HashSet<>();
        for (int i = 0; i < items.size(); i++) {
            PricingRequestItemDto item = items.get(i);
            if (!isProductIdentified(item.sourceTicketItemId(), item.productId(), item.model(), item.productDescription())) {
                throw new ApiException(HttpStatus.BAD_REQUEST, identityErrorMessage(i));
            }
            if (item.sourceTicketItemId() != null && !seenSourceItemIds.add(item.sourceTicketItemId())) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "มีรายการอ้างอิงสินค้าเดิมซ้ำกัน");
            }
        }

        int rows = requests.transition(id, PricingRequestStatus.DRAFT, PricingRequestStatus.SUBMITTED, null, null);
        if (rows == 0) {
            // Compare-and-set miss: someone else changed this row between the requireViewable() read above and this call.
            // Don't re-query to build a nicer message — see PricingRequestRepository.transition's Javadoc for why.
            throw new ApiException(HttpStatus.CONFLICT, "คำขอราคาถูกแก้ไขโดยผู้ใช้อื่น กรุณาโหลดข้อมูลใหม่แล้วลองอีกครั้ง");
        }
        requests.addEvent(id, summary.ticketId(), actor.id(), actor.name(),
            PricingRequestEventKind.PRICING_REQUEST_SUBMITTED, PricingRequestStatus.DRAFT,
            PricingRequestStatus.SUBMITTED, null, null);
        // Stock lines (V194, R4): a request made ONLY of สต็อกในไทย lines has nothing for Import to do - no factory
        // quote, no ETA - so it goes straight to the CEO and Import is NOT told.
        if (allInThailand(items)) {
            int toCeo = requests.transition(id, PricingRequestStatus.SUBMITTED,
                PricingRequestStatus.READY_FOR_CEO_REVIEW, null, null);
            if (toCeo == 0) {
                throw new ApiException(HttpStatus.CONFLICT, "คำขอราคาถูกแก้ไขโดยผู้ใช้อื่น กรุณาโหลดข้อมูลใหม่แล้วลองอีกครั้ง");
            }
            requests.addEvent(id, summary.ticketId(), actor.id(), actor.name(),
                PricingRequestEventKind.PRICING_COSTING_SUBMITTED, PricingRequestStatus.SUBMITTED,
                PricingRequestStatus.READY_FOR_CEO_REVIEW,
                "สต็อกในไทยทั้งหมด - ส่งให้ CEO กำหนดราคาโดยไม่ผ่านฝ่ายนำเข้า", null);
            notifyCeo(summary, PricingRequestEventKind.PRICING_COSTING_SUBMITTED,
                CeoReviewNotice.message(
                    actor.name() + " ส่งคำขอราคาสต็อกในไทยทั้งหมด — รอ CEO ตั้งราคา",
                    summary, requests.findItems(id), null));
            return detail(id);
        }
        if (carryFactoryQuotesForwardOnSubmit(summary, actor)) {
            return detail(id);
        }
        notifications.notifyByRoleForPricingRequest("import", summary.id(), "PRICING_REQUEST_SUBMITTED",
            "คำขอราคา " + summary.requestCode() + " รอการรับเรื่อง");
        notifyCeo(summary, PricingRequestEventKind.PRICING_REQUEST_SUBMITTED,
            "คำขอราคา " + summary.requestCode() + " ถูกส่งเข้าสู่ Pricing workflow");
        return detail(id);
    }

    /**
     * Reissue-through-CEO-chain: a customer-change revision that changes
     * only the commercial terms — same products, same requested quantities — reuses its parent's
     * factory quotes and goes straight to the CEO instead of round-tripping through Import for
     * prices nobody disputed.
     *
     * <p>Runs at SUBMIT time, not at revision-creation time, and that timing is load-bearing:
     * {@code sales.factory_quote_item.pricing_request_item_id} is {@code ON DELETE RESTRICT}, while
     * {@code updateDraft} replaces a draft's items with a DELETE + re-INSERT. Copying quotes onto a
     * still-DRAFT child would therefore make the child's own items undeletable and turn the next
     * {@code updateDraft} into a raw constraint violation. After submit the items are frozen, so
     * there is nothing to collide with.
     *
     * <p>Deliberately fails OPEN, in the sense that every "no" lands the request on the ordinary
     * Import path rather than raising: the shortcut is an optimisation, and refusing to take it is
     * always safe. It is also placed AFTER the submit event above, so the audit trail reads
     * submitted-then-advanced rather than inventing a submit that never happened.
     *
     * @return true when the request was advanced to READY_FOR_CEO_REVIEW.
     */
    private boolean carryFactoryQuotesForwardOnSubmit(PricingRequestSummaryDto summary, UserPrincipal actor) {
        PricingRequestSummaryDto submitted = requests.findSummary(summary.id()).orElse(null);
        if (submitted == null || !factoryQuoteCarryForward.carryForwardOnSubmit(submitted, actor.id())) {
            return false;
        }
        // Advance eligible submissions to CEO review; a concurrent transition miss leaves the valid submission on the
        // Import path.
        int transitioned = requests.transition(summary.id(), PricingRequestStatus.SUBMITTED,
            PricingRequestStatus.READY_FOR_CEO_REVIEW, null, null);
        if (transitioned == 0) {
            return false;
        }
        // Same event kind FactoryQuoteService.markReadyForCosting emits for the same transition, so "became ready for
        // CEO review" reads as one consistent trail regardless of which path produced it.
        requests.addEvent(summary.id(), summary.ticketId(), actor.id(), actor.name(),
            PricingRequestEventKind.PRICING_COSTING_SUBMITTED, PricingRequestStatus.SUBMITTED,
            PricingRequestStatus.READY_FOR_CEO_REVIEW,
            "Factory quotes carried forward unchanged from the superseded pricing request "
                + "— advanced for CEO review without a new Import round-trip", null);
        notifyCeo(summary, PricingRequestEventKind.PRICING_COSTING_SUBMITTED,
            CeoReviewNotice.message(
                actor.name() + " ส่งคำขอราคาใหม่โดยใช้ราคาโรงงานเดิม — รอ CEO ตั้งราคา",
                summary, requests.findItems(summary.id()), factoryQuoteCarryForward.ceoReviewCosts(summary)));
        return true;
    }

    /**
     * Ties a request that has no job (V283) to one. Allowed at any status: a quotation cannot exist yet, because
     * every quotation path refuses a request without a job. Only someone who could raise a request on that job may
     * link it, and only to a live job whose order is not yet confirmed (an add-on order is itself a job to pick).
     * A paused or lost job is woken by the caller first, as when a request is created on one.
     */
    @Transactional
    public PricingRequestDetailDto link(long id, long ticketId, Long partyId, UserPrincipal actor) {
        requireRole(actor, SALES_ROLES);
        PricingRequestSummaryDto summary = requireViewable(id, actor);
        if (!canActOnDeal(summary.ticketCreatedById(), summary.ticketKeyedById(), actor)) {
            throw new ApiException(HttpStatus.FORBIDDEN, "ไม่มีสิทธิ์เข้าถึงรายการนี้");
        }
        if (summary.ticketId() != null) {
            throw new ApiException(HttpStatus.CONFLICT, "คำขอราคานี้ผูกกับงานแล้ว");
        }
        TicketSummaryDto ticket = requireTicket(ticketId);
        if (!canActOnDeal(ticket, actor)) {
            throw new ApiException(HttpStatus.FORBIDDEN, "ไม่มีสิทธิ์เข้าถึงรายการนี้");
        }
        requireActive(ticket);
        if (ticket.paymentStatus() != null) {
            throw new ApiException(HttpStatus.CONFLICT, "งานนี้ยืนยันคำสั่งซื้อแล้ว ให้เลือกออเดอร์เพิ่มของงานนี้");
        }
        validateParty(ticketId, partyId, summary.recipientType());
        validateRecipientContactBelongsToCustomer(summary.recipientContactId(), ticket, partyId);
        if (requests.linkToTicket(id, ticketId, partyId) == 0) {
            throw new ApiException(HttpStatus.CONFLICT, "คำขอราคาถูกแก้ไขโดยผู้ใช้อื่น กรุณาโหลดข้อมูลใหม่แล้วลองอีกครั้ง");
        }
        requests.addEvent(id, ticketId, actor.id(), actor.name(),
            PricingRequestEventKind.PRICING_REQUEST_UPDATED, summary.status(), summary.status(),
            "ผูกกับงาน " + ticket.code(), null);
        return detail(id);
    }

    @Transactional
    public PricingRequestDetailDto pickup(long id, UserPrincipal actor) {
        requireRole(actor, IMPORT_ROLES);
        PricingRequestSummaryDto summary = requireViewable(id, actor);
        if (!PricingRequestStatus.SUBMITTED.equals(summary.status())) {
            throw new ApiException(HttpStatus.CONFLICT, "รับเรื่องได้เฉพาะคำขอราคาที่ถูกยื่นแล้วเท่านั้น");
        }
        TicketSummaryDto ticket = ticketOrNull(summary);
        requireActive(ticket);
        // Stock lines (V194, R4): an all-in-Thailand request never belongs to Import's queue.
        if (allInThailand(requests.findItems(id))) {
            throw new ApiException(HttpStatus.CONFLICT,
                "คำขอราคานี้เป็นสต็อกในไทยทั้งหมด ไม่ต้องผ่านฝ่ายนำเข้า");
        }
        // CRITICAL: this assigns the Import employee to the PRICING REQUEST only, never to sales.ticket.assigned_to.
        int rows = requests.transition(id, PricingRequestStatus.SUBMITTED, PricingRequestStatus.IMPORT_REVIEWING,
            actor.id(), null);
        if (rows == 0) {
            // Compare-and-set miss: someone else already picked this up between requireViewable()'s read and here.
            throw new ApiException(HttpStatus.CONFLICT, "คำขอราคานี้ถูกรับเรื่องไปแล้วโดยผู้ใช้อื่น");
        }
        requests.addEvent(id, summary.ticketId(), actor.id(), actor.name(),
            PricingRequestEventKind.PRICING_REQUEST_PICKED_UP, PricingRequestStatus.SUBMITTED,
            PricingRequestStatus.IMPORT_REVIEWING, null, null);
        notifications.notifyEmployeeForPricingRequest(summary.requestedById(), summary.id(), "PICKED_UP",
            "คำขอราคา " + summary.requestCode() + " ถูกรับเรื่องแล้ว");
        notifyCeo(summary, PricingRequestEventKind.PRICING_REQUEST_PICKED_UP,
            "คำขอราคา " + summary.requestCode() + " ถูกรับเรื่องโดย Import");
        return detail(id);
    }

    /**
     * Import names the factory on ONE line Sales left blank.
     *
     * <p><b>Why this exists.</b> A pricing-request line may be submitted with no catalog product —
     * that is the whole point of asking Import to price something the catalogue does not carry
     * yet — and such a line gets no factory from {@code snapshotCatalogSelections} either. The
     * factory check is therefore deferred to {@code FactoryQuoteService#groupByFactory}, which
     * 422s at the สร้างร่างอีเมล step. Nothing else can supply the missing value: {@link
     * #updateDraft} is DRAFT-only and sales-owner-only, the request is past DRAFT by the time
     * Import sees it, and there is no MORE_INFO_REQUIRED send-back. Without this method a blank
     * factory would be a DEAD END whose only escape is cancelling the request and asking Sales to
     * raise a new one.
     *
     * <p><b>Why Import and not Sales.</b> Import is the role that talks to factories and the role
     * the 422 blocks; the value being supplied is a routing decision about who to ask for a price,
     * which is Import's own job. This is an authorization change, stated deliberately and pinned
     * against real Postgres by {@code PricingFactoryQuoteCostingIntegrationTest#setItemFactory_*}.
     *
     * <p><b>Deliberately a gap-FILL, never a re-route.</b> A line that already has a factory —
     * from the catalog snapshot or from Sales's own free text — is refused with a 409, because
     * {@code sales.factory_quote} rows are grouped by factory NAME: moving a line after its quote
     * exists would strand that quote's item list. Correcting a wrong factory is a new revision,
     * not an edit in place.
     *
     * <p><b>A factory already contacted takes the line too (spec 0002).</b> A REQUESTED quote gains
     * a blank line in place. An answered quote gets a new revision with the saved prices and a
     * blank line, back at RESPONSE_RECEIVED, so the CEO gate stays closed until Import prices the
     * line and confirms the quote again. A NOT_AVAILABLE factory is refused.
     *
     * <p><b>factoryId, resolved against the master row.</b> {@code request} carries a
     * {@code factoryId} rather than a free-typed name (see
     * {@code SetItemFactoryRequest}'s own Javadoc for why). A factoryId that does not exist is a
     * 404: sales/import may only pick from existing factories, so an unresolvable id here means
     * the caller sent something this endpoint never offered, not a value worth silently accepting.
     */
    @Transactional
    public PricingRequestDetailDto setItemFactory(long id, long itemId, SetItemFactoryRequest request,
                                                  UserPrincipal actor) {
        requireRole(actor, IMPORT_ROLES);
        PricingRequestSummaryDto summary = requireViewable(id, actor);
        if (!FACTORY_ROUTING_STATUSES.contains(summary.status())) {
            throw new ApiException(HttpStatus.CONFLICT,
                "ระบุโรงงานได้เฉพาะคำขอราคาที่อยู่ระหว่างการดำเนินการของฝ่ายนำเข้าเท่านั้น (สถานะปัจจุบัน: '"
                    + summary.status() + "')");
        }
        requireActive(ticketOrNull(summary));

        long factoryId = request.factoryId();
        String factory = requests.findFactoryNameById(factoryId)
            .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "ไม่พบโรงงานนี้ในระบบ"));
        PricingRequestItemDto item = requests.findItems(id).stream()
            .filter(candidate -> candidate.id() == itemId)
            .findFirst()
            .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "ไม่พบรายการสินค้านี้ในคำขอราคานี้"));
        if (item.stockSource() != null) {
            // Stock lines (V194, R3) are never sent to a factory.
            throw new ApiException(HttpStatus.CONFLICT,
                "รายการจากสต็อกไม่ส่งให้โรงงาน จึงระบุโรงงานไม่ได้");
        }
        String existing = item.resolvedFactory();
        if (factory.equals(existing)) {
            return detail(id); // A retried save: the line is already where the caller wants it.
        }
        if (existing != null) {
            throw new ApiException(HttpStatus.CONFLICT,
                "รายการนี้ระบุโรงงานไว้แล้ว (" + existing + ") — หากต้องการเปลี่ยนโรงงาน ต้องสร้างคำขอราคารอบใหม่");
        }
        FactoryQuoteDto targetQuote = requests.lockCurrentFactoryQuote(id, factory).orElse(null);
        if (targetQuote != null && FactoryQuoteStatus.NOT_AVAILABLE.equals(targetQuote.status())) {
            throw new ApiException(HttpStatus.CONFLICT,
                "โรงงาน '" + factory + "' แจ้งว่าเสนอราคาไม่ได้ กรุณาเลือกโรงงานอื่น");
        }

        int rows = requests.fillItemFactory(id, itemId, factoryId, factory);
        if (rows == 0) {
            // Lost race against another Import user filling the same blank between the read above and this write — the
            // repository's own WHERE clause is what caught it. Same shape and same message as every other compare-and-set
            // miss in this class.
            throw new ApiException(HttpStatus.CONFLICT,
                "คำขอราคาถูกแก้ไขโดยผู้ใช้อื่น กรุณาโหลดข้อมูลใหม่แล้วลองอีกครั้ง");
        }
        if (targetQuote != null && !FactoryQuoteStatus.DRAFT.equals(targetQuote.status())) {
            boolean hadPendingLeadTime = !FactoryQuoteStatus.REQUESTED.equals(targetQuote.status())
                && requests.hasPendingLeadTimeChange(targetQuote.id());
            if (!requests.addItemToContactedQuote(targetQuote, itemId, "เพิ่มรายการ " + item.displayName(), actor.id())) {
                throw new ApiException(HttpStatus.CONFLICT,
                    "คำขอราคาถูกแก้ไขโดยผู้ใช้อื่น กรุณาโหลดข้อมูลใหม่แล้วลองอีกครั้ง");
            }
            if (hadPendingLeadTime) {
                LeadTimeChangeService.notifyRepAndManagers(notifications, summary,
                    PricingRequestEventKind.LEAD_TIME_CHANGE_WITHDRAWN,
                    LeadTimeChangeService.notice(summary,
                        "ระบบถอนคำขอเปลี่ยนระยะเวลานำเข้าของโรงงาน " + factory
                            + " อัตโนมัติ — ฝ่ายนำเข้า (" + actor.name() + ") เพิ่มรายการในใบราคาโรงงาน",
                        "แจ้งเพื่อทราบ ไม่ต้องอนุมัติแล้ว"));
            }
        }
        requests.addEvent(id, summary.ticketId(), actor.id(), actor.name(),
            PricingRequestEventKind.PRICING_REQUEST_ITEM_FACTORY_SET, summary.status(), summary.status(),
            "ระบุโรงงาน '" + factory + "' ให้รายการ " + item.displayName(), null);
        return detail(id);
    }

    /**
     * Import / CEO corrects the typed specs of EXISTING lines after submission. UPDATE in place (ids stay, so factory
     * quotes, costings and decisions keep pointing at the line); no add/remove; nothing downstream is reset. Same
     * validation and derived quantities as the draft path. Source/product/variant/stock source are kept from the row.
     */
    @Transactional
    public PricingRequestDetailDto editItems(long id, UpdatePricingRequestItemsRequest request, UserPrincipal actor) {
        if (!"import".equals(actor.role()) && !"ceo".equals(actor.role())) {
            throw new ApiException(HttpStatus.FORBIDDEN, "ไม่มีสิทธิ์เข้าถึงรายการนี้");
        }
        PricingRequestSummaryDto summary = requireViewable(id, actor);
        if (!FACTORY_ROUTING_STATUSES.contains(summary.status())) {
            throw new ApiException(HttpStatus.CONFLICT,
                "แก้ไขรายการสินค้าได้เฉพาะคำขอราคาที่อยู่ระหว่างการดำเนินการของฝ่ายนำเข้าเท่านั้น (สถานะปัจจุบัน: '"
                    + summary.status() + "')");
        }
        requireActive(ticketOrNull(summary));
        Map<Long, PricingRequestItemDto> existing = new java.util.HashMap<>();
        requests.findItems(id).forEach(i -> existing.put(i.id(), i));
        Set<Long> seen = new HashSet<>();
        List<PricingRequestItemRequest> raw = new ArrayList<>();
        for (var edit : request.items()) {
            PricingRequestItemDto old = existing.get(edit.pricingRequestItemId());
            if (old == null) {
                throw new ApiException(HttpStatus.BAD_REQUEST,
                    "ไม่พบรายการสินค้า " + edit.pricingRequestItemId() + " ในคำขอราคานี้");
            }
            if (!seen.add(old.id())) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "มีรายการสินค้าซ้ำกัน");
            }
            raw.add(withPersistedIdentity(edit.item(), old));
        }
        validateItems(raw);
        List<PricingRequestItemRequest> resolved = resolveItems(raw);
        List<String> changes = new ArrayList<>();
        for (int i = 0; i < resolved.size(); i++) {
            PricingRequestItemDto old = existing.get(request.items().get(i).pricingRequestItemId());
            List<String> fields = changedFields(old, resolved.get(i));
            if (fields.isEmpty()) {
                continue;
            }
            if (!requests.updateItemInPlace(id, old.id(), resolved.get(i))) {
                throw new ApiException(HttpStatus.CONFLICT, "คำขอราคาถูกแก้ไขโดยผู้ใช้อื่น กรุณาโหลดข้อมูลใหม่แล้วลองอีกครั้ง");
            }
            changes.add(old.displayName() + " (" + String.join(", ", fields) + ")");
        }
        if (!changes.isEmpty()) {
            if (!requests.touchWhileIn(id, FACTORY_ROUTING_STATUSES)) {
                throw new ApiException(HttpStatus.CONFLICT, "คำขอราคาถูกแก้ไขโดยผู้ใช้อื่น กรุณาโหลดข้อมูลใหม่แล้วลองอีกครั้ง");
            }
            requests.addEvent(id, summary.ticketId(), actor.id(), actor.name(),
                PricingRequestEventKind.PRICING_REQUEST_ITEMS_EDITED, summary.status(), summary.status(),
                "แก้ไขรายการสินค้า: " + String.join(", ", changes), null);
        }
        return detail(id);
    }

    /** Identity and routing stay as persisted; a stock line is resolved as a stock line (its source is not editable). */
    private static PricingRequestItemRequest withPersistedIdentity(PricingRequestItemRequest i, PricingRequestItemDto o) {
        return new PricingRequestItemRequest(
            o.sourceTicketItemId(), o.productId(), o.variantId(), i.brand(), i.model(),
            i.productDescription(), i.color(), i.texture(), i.size(), o.factory(), i.requestedQty(),
            i.requestedQtySqm(), i.requestedUnit(), i.requestedUnitBasis(), i.quantityType(),
            i.targetDeliveryDate(), i.deliveryLocation(), i.specialRequirement(), i.productCode(),
            i.thicknessMm(), i.sqmPerPiece(), i.quantityMode(), i.areaSqm(), i.piecesInput(),
            i.wastageMode(), i.wastageValue(), i.piecesPerBox(), i.sqmPerBox(), i.roundToFullBox(),
            i.originCountry(), i.leadTimeMinDays(), i.leadTimeMaxDays(), i.piecesBeforeWastage(),
            i.piecesAfterWastage(), i.boxes(), i.originCountryOther(),
            o.stockSource() == null ? null : STOCK_IN_THAILAND,
            i.requestedCurrency(), i.requestedPriceUnitBasis());
    }

    private static List<String> changedFields(PricingRequestItemDto o, PricingRequestItemRequest n) {
        List<String> out = new ArrayList<>();
        diff(out, "ยี่ห้อ", o.brand(), n.brand());
        diff(out, "รุ่น", o.model(), n.model());
        diff(out, "รายละเอียด", o.productDescription(), n.productDescription());
        diff(out, "สี", o.color(), n.color());
        diff(out, "พื้นผิว", o.texture(), n.texture());
        diff(out, "ขนาด", o.size(), n.size());
        diff(out, "รหัสสินค้า", o.productCode(), n.productCode());
        diff(out, "ความหนา", o.thicknessMm(), n.thicknessMm());
        diff(out, "ตร.ม./แผ่น", o.sqmPerPiece(), n.sqmPerPiece());
        diff(out, "จำนวน", o.requestedQty(), n.requestedQty());
        diff(out, "ตร.ม.", o.requestedQtySqm(), n.requestedQtySqm());
        diff(out, "หน่วยจำนวน", o.requestedUnit(), n.requestedUnit());
        diff(out, "หน่วยจำนวน (basis)", o.requestedUnitBasis(), n.requestedUnitBasis());
        diff(out, "ก่อนเผื่อ", o.piecesBeforeWastage(), n.piecesBeforeWastage());
        diff(out, "หลังเผื่อ", o.piecesAfterWastage(), n.piecesAfterWastage());
        diff(out, "กล่อง", o.boxes(), n.boxes());
        diff(out, "วิธีกรอกจำนวน", o.quantityMode(), n.quantityMode());
        diff(out, "พื้นที่", o.areaSqm(), n.areaSqm());
        diff(out, "จำนวนแผ่น", o.piecesInput(), n.piecesInput());
        diff(out, "เผื่อ", o.wastageMode() + "/" + o.wastageValue(), n.wastageMode() + "/" + n.wastageValue());
        diff(out, "แผ่น/กล่อง", o.piecesPerBox(), n.piecesPerBox());
        diff(out, "ตร.ม./กล่อง", o.sqmPerBox(), n.sqmPerBox());
        diff(out, "ปัดเต็มกล่อง", o.roundToFullBox(), n.roundToFullBox() == null || n.roundToFullBox());
        diff(out, "ประเภทจำนวน", o.quantityType(), n.quantityType());
        diff(out, "วันที่ต้องการ", o.targetDeliveryDate(), n.targetDeliveryDate());
        diff(out, "สถานที่ส่ง", o.deliveryLocation(), n.deliveryLocation());
        diff(out, "ข้อกำหนดพิเศษ", o.specialRequirement(), n.specialRequirement());
        diff(out, "ประเทศต้นทาง", o.originCountry(), n.originCountry());
        diff(out, "ประเทศต้นทาง (ระบุ)", o.originCountryOther(), n.originCountryOther());
        diff(out, "ระยะเวลานำเข้า", o.leadTimeMinDays() + "-" + o.leadTimeMaxDays(),
            n.leadTimeMinDays() + "-" + n.leadTimeMaxDays());
        diff(out, "สกุลเงิน", o.requestedCurrency(), n.requestedCurrency());
        diff(out, "หน่วยราคา", o.requestedPriceUnitBasis(), n.requestedPriceUnitBasis());
        return out;
    }

    private static void diff(List<String> out, String label, Object a, Object b) {
        if (a instanceof BigDecimal x && b instanceof BigDecimal y ? x.compareTo(y) != 0
                : !java.util.Objects.equals(blankToNull(a), blankToNull(b))) {
            out.add(label);
        }
    }

    private static Object blankToNull(Object v) {
        return v instanceof String s && s.isBlank() ? null : v;
    }

    /** Once the customer's order is confirmed (payment track started) no new pricing round may start on the deal. */
    private static void requireOrderNotConfirmed(TicketSummaryDto ticket) {
        if (ticket != null && ticket.paymentStatus() != null) {
            throw new ApiException(HttpStatus.CONFLICT,
                "ยืนยันคำสั่งซื้อของงานนี้แล้ว จึงเริ่มรอบราคาใหม่ไม่ได้ — การเปลี่ยนแปลงหลังยืนยันต้องทำเป็นการแก้ไขคำสั่งซื้อ");
        }
    }

    /** True when the request is non-empty and EVERY line is สต็อกในไทย (R4). */
    private static boolean allInThailand(List<PricingRequestItemDto> items) {
        return !items.isEmpty() && items.stream().allMatch(i -> STOCK_IN_THAILAND.equals(i.stockSource()));
    }

    @Transactional
    public PricingRequestDetailDto cancel(long id, CancelPricingRequestRequest request, UserPrincipal actor) {
        PricingRequestSummaryDto summary = requireViewable(id, actor);
        // Deliberately NO requireTicket/requireActive here (unlike updateDraft): a request on a dead deal
        // (ON_HOLD/DORMANT/etc.) must still be cancellable — that is the one mutation that should always be available
        // on a stalled deal, not blocked by it. Do not add a lifecycle gate to this method.
        if (!"ceo".equals(actor.role()) && !(DealOwnership.isOwnerOrKeyer(summary.ticketCreatedById(), summary.ticketKeyedById(), actor.id()) || tickets.holdsAllSalesDocumentsGrant(actor))) {
            throw new ApiException(HttpStatus.FORBIDDEN, "ไม่มีสิทธิ์เข้าถึงรายการนี้");
        }
        if (!PricingRequestStatus.canTransition(summary.status(), PricingRequestStatus.CANCELLED)) {
            throw new ApiException(HttpStatus.CONFLICT,
                "ไม่สามารถยกเลิกคำขอราคาที่อยู่ในสถานะ '" + summary.status() + "' ได้");
        }
        int rows = requests.transition(id, summary.status(), PricingRequestStatus.CANCELLED, null, actor.id());
        if (rows == 0) {
            throw new ApiException(HttpStatus.CONFLICT, "คำขอราคาถูกแก้ไขโดยผู้ใช้อื่น กรุณาโหลดข้อมูลใหม่แล้วลองอีกครั้ง");
        }
        requests.cancelOpenChildrenForDeadRequest(id, request.reason(), actor.id());
        // Live on the main path: a cancel from CEO_REVIEWING retires a DRAFT decision, and one from
        // APPROVED_FOR_QUOTATION retires an APPROVED decision plus any DRAFT quotation built from
        // it. (Earlier statuses cannot co-exist with an open pricing_decision, which needs
        // READY_FOR_CEO_REVIEW+, or a quotation, which needs APPROVED_FOR_QUOTATION.)
        requests.supersedeOpenPricingDecisionAndQuotation(id);
        String metadataJson = toReasonMetadataJson(request.reason());
        requests.addEvent(id, summary.ticketId(), actor.id(), actor.name(),
            PricingRequestEventKind.PRICING_REQUEST_CANCELLED, summary.status(), PricingRequestStatus.CANCELLED,
            request.reason(), metadataJson);
        // A dead revision hands the parent's still-ISSUED offer back.
        requests.reviveParentOfCancelledRevision(id).ifPresent(parentId -> requests.addEvent(
            parentId, summary.ticketId(), actor.id(), actor.name(), PricingRequestEventKind.PRICING_REQUEST_REVISED,
            PricingRequestStatus.SUPERSEDED, PricingRequestStatus.QUOTATION_ISSUED,
            "ยกเลิกรอบแก้ไขแล้ว — กลับมาใช้ใบเสนอราคาเดิม", "{}"));
        notifyCeo(summary, PricingRequestEventKind.PRICING_REQUEST_CANCELLED,
            "คำขอราคา " + summary.requestCode() + " ถูกยกเลิก");
        notifyAssignedImport(summary, actor, PricingRequestEventKind.PRICING_REQUEST_CANCELLED,
            actor.name() + " ยกเลิกคำขอราคา " + summary.requestCode() + " — เหตุผล: " + request.reason(),
            STOP_REQUEST_LINE);
        return detail(id);
    }

    @Transactional
    public PricingRequestDetailDto createCustomerChangeRevision(long id, CustomerChangeRevisionRequest request,
                                                                UserPrincipal actor) {
        requireRole(actor, SALES_ROLES);
        PricingRequestSummaryDto parent = requireViewable(id, actor);
        if (!(DealOwnership.isOwnerOrKeyer(parent.ticketCreatedById(), parent.ticketKeyedById(), actor.id()) || tickets.holdsAllSalesDocumentsGrant(actor))) {
            throw new ApiException(HttpStatus.FORBIDDEN, "ไม่มีสิทธิ์เข้าถึงรายการนี้");
        }
        // The state machine is the ONLY authority on which statuses a customer-change revision may
        // start from (no separate denylist, which would drift from PricingRequestStatus.ALLOWED).
        // Deriving the gate from canTransition means this 409 and the repository's
        // IllegalStateException can never disagree about what is legal.
        //
        // QUOTATION_ACCEPTED gets its own message: once the customer has accepted, changing the
        // deal is an order amendment, not a quotation revision.
        if (PricingRequestStatus.QUOTATION_ACCEPTED.equals(parent.status())) {
            throw new ApiException(HttpStatus.CONFLICT,
                "ลูกค้ายอมรับใบเสนอราคาแล้ว จึงแก้ไขผ่าน revision ของคำขอราคาไม่ได้ "
                    + "— การเปลี่ยนแปลงหลังลูกค้ายอมรับต้องทำเป็นการแก้ไขคำสั่งซื้อ");
        }
        if (!PricingRequestStatus.canTransition(parent.status(), PricingRequestStatus.SUPERSEDED)) {
            throw new ApiException(HttpStatus.CONFLICT,
                "สร้าง revision จากการเปลี่ยนแปลงของลูกค้าได้เฉพาะจากคำขอราคาที่ยื่นและยังดำเนินการอยู่เท่านั้น");
        }
        TicketSummaryDto ticket = ticketOrNull(parent);
        requireActive(ticket);
        requireOrderNotConfirmed(ticket);
        validateClientRequestId(request.clientRequestId());
        PricingRequestSummaryDto existing = existingForClientRequest(actor.id(), request.clientRequestId());
        if (existing != null) {
            if (existing.parentPricingRequestId() == null || existing.parentPricingRequestId() != id) {
                throw new ApiException(HttpStatus.CONFLICT,
                    "clientRequestId นี้ถูกใช้ไปแล้วกับคำขอราคาอื่น");
            }
            return detail(existing.id());
        }
        validateRecipient(request.recipientType());
        // A customer-change revision must not be able to change WHO the pricing request is for.
        // request.recipientType() is @NotBlank on the DTO and already rejected as invalid by
        // validateRecipient() above if null/unknown, so by this point it is always one of
        // PricingRequestRecipient's real values — never "absent" in a way that could mean
        // "unchanged". The only remaining question is whether it EQUALS the parent's own
        // recipientType, and if it does not, this is not a revision at all: it is an attempt to
        // redirect the pricing request to a different recipient while reusing the SUPERSEDED
        // cascade below (supersedeForCustomerRevision) and, later,
        // CustomerQuotationService#issue's supersedeSupersededChainQuotations — which retires
        // EVERY other ISSUED quotation sharing this chain's root_pricing_request_id, including a
        // different recipient's already-issued, already-delivered quotation. Quoting an
        // additional recipient is createDraft's job (a new, independent PricingRequest that never
        // supersedes anything) — a revision changes the SAME recipient's terms, never the
        // recipient itself.
        requireUnchangedRecipientType(request.recipientType(), parent.recipientType());
        validateRecipientIdentifiable(request.recipientContactId(), request.recipientLabel());
        validateRecipientContactBelongsToCustomer(request.recipientContactId(), ticket, parent.partyId());
        validateCurrency(request.targetCurrency());
        validateHeaderTerms(request.paymentTermMode(), request.creditDays(),
            request.printedByDisplayId(), request.salesRepDisplayId());
        validateItems(request.items());
        validateSourceItemsBelongToTicket(parent.ticketId(), request.items());
        // V185 — see createDraft's identical comment.
        request = withResolvedItems(request, resolveItems(request.items()));

        long newId = requests.createCustomerChangeRevision(parent, request, actor.id());
        if (newId == 0L) {
            existing = existingForClientRequest(actor.id(), request.clientRequestId());
            if (existing != null) {
                return detail(existing.id());
            }
            throw new ApiException(HttpStatus.CONFLICT, "clientRequestId นี้ถูกใช้ไปแล้ว");
        }
        int superseded = requests.supersedeForCustomerRevision(parent.id(), parent.status(), newId);
        if (superseded == 0) {
            throw new ApiException(HttpStatus.CONFLICT, "คำขอราคาถูกแก้ไขโดยผู้ใช้อื่น กรุณาโหลดข้อมูลใหม่แล้วลองอีกครั้ง");
        }
        requests.cancelOpenStep2Children(parent.id(), "Customer change revision created", actor.id());
        // Also supersede any DRAFT/APPROVED pricing_decision left over from the pricing steps —
        // cancelOpenStep2Children above does not touch it.
        //
        // This deliberately does NOT supersede the parent's QUOTATION: superseding an ISSUED
        // quotation the instant a revision is created would leave the customer with no live offer
        // while the new chain runs, and nothing to fall back to if the CEO refuses the new price.
        // The already issued quotation STAYS ISSUED and valid while the replacement chain runs, and
        // is superseded only when the replacement quotation is actually issued
        // (CustomerQuotationService#issue -> supersedeSupersededChainQuotations).
        //
        // The DECISION half stays eager on purpose: it is internal pricing state, not the
        // customer-facing offer, and the issued quotation carries its own frozen price snapshot
        // (sales.quotation_item), so superseding the decision cannot change what the customer was
        // quoted.
        requests.supersedeOpenPricingDecision(parent.id());
        // See supersedeOpenPricingRequestOriginDraft's own Javadoc for why this is a SEPARATE,
        // narrower call from the decision supersede just above, and why it is safe alongside the
        // "legacy ISSUED quotation stays live" rule in the block comment above: this only ever
        // touches an origin = 'PRICING_REQUEST' DRAFT, never the legacy (origin IS NULL) quotation
        // that rule protects.
        requests.supersedeOpenPricingRequestOriginDraft(parent.id());
        requests.addEvent(parent.id(), parent.ticketId(), actor.id(), actor.name(),
            PricingRequestEventKind.PRICING_REQUEST_REVISED, parent.status(), PricingRequestStatus.SUPERSEDED,
            request.revisionReason(), toRevisionMetadataJson(newId));
        requests.addEvent(newId, parent.ticketId(), actor.id(), actor.name(),
            PricingRequestEventKind.PRICING_REQUEST_CREATED, null, PricingRequestStatus.DRAFT,
            request.revisionReason(), toRevisionMetadataJson(parent.id()));
        notifyCeo(parent, PricingRequestEventKind.PRICING_REQUEST_REVISED,
            "คำขอราคา " + parent.requestCode() + " มีรอบแก้ไขใหม่ตามที่ลูกค้าขอ");
        notifyAssignedImport(parent, actor, PricingRequestEventKind.PRICING_REQUEST_REVISED,
            actor.name() + " เปลี่ยนแปลงคำขอราคา " + parent.requestCode()
                + " ตามที่ลูกค้าขอ และสร้างรอบแก้ไขใหม่ — เหตุผล: " + request.revisionReason(),
            "สิ่งที่ต้องทำต่อ: หยุดดำเนินการตามคำขอเดิม แล้วรอรอบแก้ไขใหม่ส่งเข้ามา");
        return detail(newId);
    }

    // --- Pricing Request attachments ---
    //
    // Sales may optionally attach supporting files to the Pricing Request while it is DRAFT
    // (see ATTACHMENT_EDITABLE_STATUSES); zero attachments is valid. Import can mark which of
    // those to include in the factory RFQ (factory RFQ email is manual-only); the flag's sole
    // reader is FactoryQuoteService.emailBody, at DRAFT-GENERATION time, not here.
    //
    // Every method below reuses requireViewable, which already carries the pricing-request
    // ownership rule (a "sales" actor may only reach a request on a ticket they created,
    // regardless of status — see requireViewable's own Javadoc) — this is what makes a second
    // sales rep's attempt to read/upload/delete another rep's attachments 404/403 without any
    // attachment-specific ownership check needing to be re-derived here.

    @Transactional
    public PricingRequestAttachmentDto uploadAttachment(long id, MultipartFile file, UserPrincipal actor) {
        requireRole(actor, SALES_ROLES);
        PricingRequestSummaryDto summary = requireViewable(id, actor);
        if (!(DealOwnership.isOwnerOrKeyer(summary.ticketCreatedById(), summary.ticketKeyedById(), actor.id()) || tickets.holdsAllSalesDocumentsGrant(actor))) {
            throw new ApiException(HttpStatus.FORBIDDEN, "ไม่มีสิทธิ์เข้าถึงรายการนี้");
        }
        if (!ATTACHMENT_EDITABLE_STATUSES.contains(summary.status())) {
            throw new ApiException(HttpStatus.CONFLICT,
                "แนบไฟล์ได้เฉพาะเมื่อคำขอราคายังเป็นแบบร่างเท่านั้น");
        }
        TicketSummaryDto ticket = ticketOrNull(summary);
        requireActive(ticket);
        FileStorageService.StoredFile stored = fileStorage.store("pricing-request", id, file, Set.of());
        // The disk copy above is NOT part of this transaction. saveAttachment and addEvent below can both still fail,
        // rolling this method back and leaving the file on disk with no sales.pricing_request_attachment row
        // referencing it.
        fileStorage.deleteOnRollback(stored);
        PricingRequestAttachmentDto attachment = requests.saveAttachment(id, stored.fileName(), stored.filePath(),
            stored.mimeType(), stored.fileSize(), actor.id());
        requests.addEvent(id, summary.ticketId(), actor.id(), actor.name(),
            PricingRequestEventKind.PRICING_REQUEST_UPDATED, summary.status(), summary.status(),
            "Attachment uploaded: " + attachment.fileName(), null);
        return attachment;
    }

    public List<PricingRequestAttachmentDto> listAttachments(long id, UserPrincipal actor) {
        requireViewable(id, actor);
        return requests.findAttachments(id);
    }

    /** Resolves and authorizes an attachment id back to its parent request in one step. */
    private PricingRequestAttachmentDto requireViewableAttachment(long attachmentId, UserPrincipal actor) {
        PricingRequestAttachmentDto attachment = requests.findAttachment(attachmentId)
            .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "ไม่พบไฟล์แนบของคำขอราคานี้"));
        requireViewable(attachment.pricingRequestId(), actor);
        return attachment;
    }

    public PricingRequestAttachmentDto getAttachment(long attachmentId, UserPrincipal actor) {
        return requireViewableAttachment(attachmentId, actor);
    }

    public String attachmentFilePath(long attachmentId, UserPrincipal actor) {
        requireViewableAttachment(attachmentId, actor);
        String path = requests.findAttachmentFilePath(attachmentId);
        if (path == null) {
            throw new ApiException(HttpStatus.NOT_FOUND, "ไม่พบไฟล์แนบของคำขอราคานี้");
        }
        return path;
    }

    @Transactional
    public void deleteAttachment(long attachmentId, UserPrincipal actor) {
        requireRole(actor, SALES_ROLES);
        PricingRequestAttachmentDto attachment = requests.findAttachment(attachmentId)
            .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "ไม่พบไฟล์แนบของคำขอราคานี้"));
        PricingRequestSummaryDto summary = requireViewable(attachment.pricingRequestId(), actor);
        if (!(DealOwnership.isOwnerOrKeyer(summary.ticketCreatedById(), summary.ticketKeyedById(), actor.id()) || tickets.holdsAllSalesDocumentsGrant(actor))) {
            throw new ApiException(HttpStatus.FORBIDDEN, "ไม่มีสิทธิ์เข้าถึงรายการนี้");
        }
        if (!ATTACHMENT_EDITABLE_STATUSES.contains(summary.status())) {
            throw new ApiException(HttpStatus.CONFLICT,
                "ลบไฟล์แนบได้เฉพาะเมื่อคำขอราคายังเป็นแบบร่างเท่านั้น");
        }
        String path = requests.findAttachmentFilePath(attachmentId);
        requests.deleteAttachment(attachmentId);
        // Deferred to commit, not done here: this method is @Transactional, and a disk delete is
        // not. Removing the bytes inline would let a rollback restore the
        // sales.pricing_request_attachment row while the file it points at stayed gone — a document
        // the pricing request still lists and nobody can ever download again. Same hazard as in
        // AttachmentController#delete, and the mirror of the deleteOnRollback guard in
        // uploadAttachment just above.
        //
        // deleteOnCommit is best-effort and cannot throw (it logs a WARN instead), so metadata
        // removal stays authoritative and a file that is already gone still does not fail the
        // workflow.
        fileStorage.deleteOnCommit(path);
    }

    /** Import controls factory-email inclusion only after request visibility checks; private drafts remain
     * inaccessible. */
    @Transactional
    public PricingRequestAttachmentDto setAttachmentIncludeInFactoryEmail(
        long attachmentId, UpdatePricingRequestAttachmentRequest request, UserPrincipal actor
    ) {
        requireRole(actor, IMPORT_ROLES);
        PricingRequestAttachmentDto attachment = requireViewableAttachment(attachmentId, actor);
        int rows = requests.setIncludeInFactoryEmail(attachmentId, Boolean.TRUE.equals(request.includeInFactoryEmail()));
        if (rows == 0) {
            throw new ApiException(HttpStatus.CONFLICT, "ไม่สามารถอัปเดตไฟล์แนบของคำขอราคานี้ได้");
        }
        return requests.findAttachment(attachment.id()).orElseThrow();
    }

    /** Whether the deal has a pricing request that is not CANCELLED. Same predicate as
     * {@link #cancelOpenForTicket}'s cascade, so "live" means one thing in this module. */
    public boolean hasOpenForTicket(long ticketId) {
        return !requests.findOpenIdsForTicket(ticketId).isEmpty();
    }

    /** Internal cascade: when a deal reaches a terminal lifecycle state (lost or cancelled — see
     * TicketService.markLost/cancel), any pricing requests still open on it can never be priced, so they are
     * cancelled here too rather than left stranded in the Import queue forever.
     *
     * <p>{@code ORDER_CONFIRMED}: the customer ordered from a direct quotation while a request was still open (request
     * #129), so that price is no longer needed. {@code reason} is then the whole sentence import reads. */
    @Transactional
    public CancelOpenForTicketResult cancelOpenForTicket(long ticketId, String reason, DeadDealCause cause,
                                                         UserPrincipal actor) {
        // Deliberately NO requireTicket/requireActive here: this method exists BECAUSE the deal just left ACTIVE (see
        // the class Javadoc above) — a lifecycle gate would make the one caller that needs this cascade fail every
        // time it runs. Do not add one.
        List<Long> openIds = requests.findOpenIdsForTicket(ticketId);
        String metadataJson = toDeadDealMetadataJson(reason);
        int cancelledCount = 0;
        List<Long> abandonedIds = new ArrayList<>();
        // A deal with an ISSUED IR already tells import via DEAL_LOST / DEAL_CANCELLED: one notice, not two.
        boolean orderConfirmed = cause == DeadDealCause.ORDER_CONFIRMED;
        boolean importToldByDealNotice = !orderConfirmed && tickets.hasIssuedImportRequest(ticketId);
        for (Long id : openIds) {
            boolean settled = false;
            for (int attempt = 1; attempt <= CANCEL_MAX_ATTEMPTS; attempt++) {
                // Read each request's own current status fresh on every attempt to pass as the compare-and-set `expected`
                // value — findOpenIdsForTicket only guarantees status <> CANCELLED at the time it ran, not which of the open
                // statuses each row is still in by the time we get here.
                PricingRequestSummaryDto summary = requests.findSummary(id).orElse(null);
                if (summary == null) {
                    // Row is gone entirely — nothing left to cancel.
                    settled = true;
                    break;
                }
                if (PricingRequestStatus.CANCELLED.equals(summary.status())) {
                    // Already cancelled by whatever raced us — the wanted end state already holds. Not a new cancellation of ours,
                    // so it does not add to cancelledCount, but it is settled, not abandoned.
                    settled = true;
                    break;
                }
                if (orderConfirmed && PricingRequestStatus.SUPERSEDED.equals(summary.status())) {
                    // The deal lives on, so a replaced round keeps its own history.
                    settled = true;
                    break;
                }
                int rows = requests.cancelForDeadDeal(id, summary.status(), actor.id());
                if (rows == 1) {
                    // The DEAD-request cascade, same as cancel() above. cancelForDeadDeal bypasses
                    // canTransition entirely and cancels from ANY open status, so its children can
                    // be at READY_FOR_COSTING (a factory quote) or SUBMITTED (a costing); a narrow
                    // predicate would miss both.
                    requests.cancelOpenChildrenForDeadRequest(id, reason, actor.id());
                    // Same as cancel()/createCustomerChangeRevision: a deal reaching a terminal
                    // lifecycle must also close out an open decision/quotation on this pricing
                    // request, not just its factory-quote/costing children.
                    requests.supersedeOpenPricingDecisionAndQuotation(id);
                    requests.addEvent(id, ticketId, actor.id(), actor.name(),
                        PricingRequestEventKind.PRICING_REQUEST_CANCELLED, summary.status(), PricingRequestStatus.CANCELLED,
                        reason, metadataJson);
                    cancelledCount++;
                    // Only a request Import was still working (decided on the status BEFORE the cascade): a
                    // superseded parent was already told "รอบแก้ไขใหม่", a quotation-issued one is finished.
                    if (IMPORT_LIVE_STATUSES.contains(summary.status()) && !importToldByDealNotice) {
                        notifyAssignedImport(summary, actor, PricingRequestEventKind.PRICING_REQUEST_CANCELLED,
                            (orderConfirmed ? reason : cause == DeadDealCause.LOST ? "งานถูกบันทึกว่าเสียงาน" : "งานถูกยกเลิก")
                                + " — คำขอราคา " + summary.requestCode() + " จึงถูกยกเลิกอัตโนมัติ",
                            STOP_REQUEST_LINE);
                    }
                    settled = true;
                    break;
                }
                // Raced: something else changed this row between the read above and this transition (e.g. the owning rep
                // cancelled it concurrently).
                log.warn("cancelOpenForTicket: transition raced on pricing request {} (ticket {}, attempt {}/{}); retrying",
                    id, ticketId, attempt, CANCEL_MAX_ATTEMPTS);
            }
            if (!settled) {
                abandonedIds.add(id);
                log.warn("cancelOpenForTicket: gave up cancelling pricing request {} for ticket {} after {} attempts (reason={}) — it remains open",
                    id, ticketId, CANCEL_MAX_ATTEMPTS, reason);
            }
        }
        return new CancelOpenForTicketResult(cancelledCount, abandonedIds);
    }

    /** The job's cancel was taken back: tell whoever at Import was told to stop, unless the deal notice (issued IR)
     * already reaches import. No authorization of its own; the one caller is TicketService#undoCancel. */
    public void notifyRestored(List<Long> requestIds, UserPrincipal actor) {
        for (Long id : requestIds) {
            requests.findSummary(id)
                .filter(summary -> IMPORT_LIVE_STATUSES.contains(summary.status())
                    && !tickets.hasIssuedImportRequest(summary.ticketId()))
                .ifPresent(summary -> notifyAssignedImport(summary, actor, PricingRequestEventKind.PRICING_REQUEST_RESTORED,
                    "งานที่ยกเลิกถูกเปิดอีกครั้ง — คำขอราคา " + summary.requestCode() + " กลับมาแล้ว",
                    "สิ่งที่ต้องทำต่อ: ดำเนินการคำขอนี้ต่อได้"));
        }
    }

    /** Result of #cancelOpenForTicket: distinguishes "nothing was open" / "cancelled everything that was open" from
     * "gave up on N requests after retrying" — a plain int count cannot express that distinction, which matters
     * because an abandoned row is left open on an otherwise-dead deal. */
    public record CancelOpenForTicketResult(int cancelledCount, List<Long> abandonedIds) {
        public CancelOpenForTicketResult {
            abandonedIds = List.copyOf(abandonedIds);
        }

        public int abandonedCount() {
            return abandonedIds.size();
        }

        public boolean hasAbandoned() {
            return !abandonedIds.isEmpty();
        }
    }

    // --- private helpers ---

    private String toReasonMetadataJson(String reason) {
        try {
            return objectMapper.writeValueAsString(Map.of("reason", reason));
        } catch (JsonProcessingException e) {
            // reason is @NotBlank String — a plain string can never actually fail Jackson serialisation, but the checked
            // exception must still be handled rather than escaping as an unhandled 500.
            throw new ApiException(HttpStatus.BAD_REQUEST, "เหตุผลการยกเลิกไม่ถูกต้อง");
        }
    }

    private String toDeadDealMetadataJson(String reason) {
        try {
            return objectMapper.writeValueAsString(Map.of("reason", reason, "cause", "DEAL_TERMINAL"));
        } catch (JsonProcessingException e) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "เหตุผลการยกเลิกไม่ถูกต้อง");
        }
    }

    private String toRevisionMetadataJson(long relatedPricingRequestId) {
        try {
            return objectMapper.writeValueAsString(Map.of("relatedPricingRequestId", relatedPricingRequestId));
        } catch (JsonProcessingException e) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ข้อมูล revision ไม่ถูกต้อง");
        }
    }

    private PricingRequestDetailDto detail(long id) {
        PricingRequestSummaryDto summary = requests.findSummary(id)
            .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "ไม่พบคำขอราคานี้"));
        return new PricingRequestDetailDto(summary, requests.findItems(id), requests.findEvents(id));
    }

    /** The one read-access rule for a single pricing request: viewer role required, and sales reps only see
     * requests on tickets they created. Every read path (get, updateDraft, submit, cancel) must go through this. */
    private PricingRequestSummaryDto requireViewable(long id, UserPrincipal actor) {
        boolean reader = isOversightReader(actor);
        if (!reader) {
            requireRole(actor, VIEWER_ROLES);
        }
        PricingRequestSummaryDto summary = requests.findSummary(id)
            .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "ไม่พบคำขอราคานี้"));
        // A DRAFT is the rep's private scratchpad (see this class's Javadoc) — only the owning sales rep and
        // managerial oversight (ceo/sales_manager) may see it. import/account must not, even though they can see every
        // other status.
        if (PricingRequestStatus.DRAFT.equals(summary.status()) && !canSeeDraft(actor, summary)) {
            throw new ApiException(HttpStatus.NOT_FOUND, "ไม่พบคำขอราคานี้");
        }
        if ("sales".equals(actor.role()) && !reader && !(DealOwnership.isOwnerOrKeyer(summary.ticketCreatedById(), summary.ticketKeyedById(), actor.id()) || tickets.holdsAllSalesDocumentsGrant(actor))) {
            throw new ApiException(HttpStatus.FORBIDDEN, "ไม่มีสิทธิ์เข้าถึงรายการนี้");
        }
        return summary;
    }

    /** Who may see a request while it is still in DRAFT status — see requireViewable. */
    private boolean canSeeDraft(UserPrincipal actor, PricingRequestSummaryDto summary) {
        return (DealOwnership.isOwnerOrKeyer(summary.ticketCreatedById(), summary.ticketKeyedById(), actor.id()) || tickets.holdsAllSalesDocumentsGrant(actor))
            || "ceo".equals(actor.role())
            || "sales_manager".equals(actor.role())
            || isOversightReader(actor);
    }

    /** READ gates only (sales_manager, or the live read-all grant outside import/account). Every write re-checks owner/role. */
    private boolean isOversightReader(UserPrincipal actor) {
        return th.co.glr.hr.auth.OversightReader.is(actor, tickets::holdsReadAllSalesGrant);
    }

    /** Why a deal's open requests are being cascade-cancelled: it was marked lost, or cancelled. */
    public enum DeadDealCause { LOST, CANCELLED, ORDER_CONFIRMED }

    /** Statuses in which Import (or the CEO, on Import's factory work) still has a live request. */
    private static final Set<String> IMPORT_LIVE_STATUSES = Set.of(
        PricingRequestStatus.IMPORT_REVIEWING, PricingRequestStatus.AWAITING_FACTORY_RESPONSE,
        PricingRequestStatus.READY_FOR_CEO_REVIEW, PricingRequestStatus.CEO_REVIEWING,
        PricingRequestStatus.APPROVED_FOR_QUOTATION);

    private static final String STOP_REQUEST_LINE =
        "สิ่งที่ต้องทำต่อ: หยุดดำเนินการกับคำขอนี้ — หากติดต่อโรงงานไปแล้ว กรุณาแจ้งโรงงาน";

    /**
     * Tell the import staffer holding this request (nobody if unassigned, nobody if they are the actor).
     * Three lines: what happened, the deal, what to do.
     */
    private void notifyAssignedImport(PricingRequestSummaryDto summary, UserPrincipal actor, String type,
                                      String line1, String line3) {
        Long assigned = summary.assignedImportId();
        if (assigned == null || assigned == actor.id()) {
            return;
        }
        notifications.notifyEmployeeForPricingRequest(assigned, summary.id(), type,
            line1 + "\n" + DealNoticeText.dealLabel(summary.ticketCode(), summary.customerName()) + "\n" + line3);
    }

    private void notifyCeo(PricingRequestSummaryDto summary, String type, String message) {
        notifications.notifyByRoleForPricingRequest("ceo", summary.id(), type, message);
    }

    private TicketSummaryDto requireTicket(long ticketId) {
        return tickets.findById(ticketId)
            .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "ไม่พบงานนี้"))
            .summary();
    }

    /** The request's job, or null while it has none yet. */
    private TicketSummaryDto ticketOrNull(PricingRequestSummaryDto summary) {
        return summary.ticketId() == null ? null : requireTicket(summary.ticketId());
    }

    /** Same rule every create/link path applies to a job: its owner or keyer, or a holder of the all-documents grant. */
    private long requestOwner(Long ticketId, Long ownerEmployeeId, UserPrincipal actor) {
        if (ownerEmployeeId == null || ownerEmployeeId == actor.id()) {
            return actor.id();
        }
        if (ticketId != null || !tickets.holdsAllSalesDocumentsGrant(actor)) {
            throw new ApiException(HttpStatus.FORBIDDEN, "ไม่มีสิทธิ์สร้างคำขอราคาแทนพนักงานขายคนอื่น");
        }
        if (!tickets.isEligibleDealOwner(ownerEmployeeId)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ผู้ที่เลือกไม่สามารถเป็นเจ้าของคำขอราคาได้");
        }
        return ownerEmployeeId;
    }

    private boolean canActOnDeal(TicketSummaryDto ticket, UserPrincipal actor) {
        return canActOnDeal(ticket.createdById(), ticket.keyedById(), actor);
    }

    private boolean canActOnDeal(long createdById, Long keyedById, UserPrincipal actor) {
        return DealOwnership.isOwnerOrKeyer(createdById, keyedById, actor.id()) || tickets.holdsAllSalesDocumentsGrant(actor);
    }

    private void requireActive(TicketSummaryDto ticket) {
        if (ticket == null) {
            return;
        }
        if (!DealLifecycle.ACTIVE.equals(ticket.lifecycle())) {
            throw new ApiException(HttpStatus.CONFLICT,
                "งานไม่ได้อยู่ในสถานะ ACTIVE (" + ticket.lifecycle() + ") จึงสร้าง/แก้ไขคำขอราคาไม่ได้");
        }
    }

    private void requireRole(UserPrincipal actor, Set<String> allowed) {
        if (!allowed.contains(actor.role()) && !(allowed.contains("sales") && tickets.holdsAllSalesDocumentsGrant(actor))) {
            throw new ApiException(HttpStatus.FORBIDDEN, "ไม่มีสิทธิ์เข้าถึงรายการนี้");
        }
    }

    private void validateRecipient(String recipientType) {
        if (!PricingRequestRecipient.isValid(recipientType)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ไม่รองรับประเภทผู้รับ '" + recipientType + "'");
        }
    }

    /**
     * Shared guard: a revision child's recipientType must never end up different from the
     * reference it descends from. Shared by the two routes that can write recipient_type onto an
     * existing revision child — {@link #createCustomerChangeRevision} (reference: the immediate
     * parent's recipientType) and {@link #updateDraft} (reference: the child row's own persisted
     * recipientType, which the invariant this guard maintains keeps equal to the parent's) — so the
     * two call sites can never drift apart and quietly reopen one of them. Both callers already
     * establish {@code requestedRecipientType} is non-null and a valid {@link
     * PricingRequestRecipient} value before reaching here (validateRecipient), so this is purely
     * the equality check, not a re-validation.
     */
    private void requireUnchangedRecipientType(String requestedRecipientType, String referenceRecipientType) {
        if (!requestedRecipientType.equals(referenceRecipientType)) {
            throw new ApiException(HttpStatus.CONFLICT,
                "ไม่สามารถเปลี่ยนผู้รับคำขอราคาผ่านการแก้ไข revision ได้ "
                    + "คำขอราคานี้เป็นของผู้รับเดิม หากต้องการเสนอราคาให้ผู้รับรายอื่น "
                    + "กรุณาสร้างคำขอราคาใหม่แทนการสร้าง revision");
        }
    }

    // Header terms: a PricingRequest has no price yet, so unlike sales.quotation's
    // deposit_percent/remainder_mode/full_payment_term trio, there is no "deposit percentage" concept here at all — just a plain two-way choice between
    // CREDIT (pairs with a required day count) and ON_DELIVERY (no day count). Validated in Java,
    // not a DB CHECK, matching quantityMode/wastageMode's own posture on the item record.
    private static final Set<String> PAYMENT_TERM_MODES = Set.of("CREDIT", "ON_DELIVERY");

    private void validateHeaderTerms(String paymentTermMode, Integer creditDays,
                                     Long printedByDisplayId, Long salesRepDisplayId) {
        if (paymentTermMode != null) {
            if (!PAYMENT_TERM_MODES.contains(paymentTermMode)) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "ไม่รองรับเงื่อนไขการชำระเงิน '" + paymentTermMode + "'");
            }
            if ("CREDIT".equals(paymentTermMode) && (creditDays == null || creditDays < 1)) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "กรุณาระบุจำนวนวันเครดิต");
            }
        }
        // printedByDisplayId/salesRepDisplayId must be checked before the repository: an unknown id
        // would 500 on the sales.pricing_request FK constraint instead of a clean 400, and an
        // active-but-ineligible employee (any id at all, sales division or not, holding no
        // CREATE_QUOTATION grant) would be silently accepted.
        // requireEligibleDisplayEmployeeId reuses the exact eligibility predicate
        // direct-deal's DealQuotationService#requireEligibleDisplayEmployeeId already enforces for
        // the identically-named fields on sales.quotation (see
        // th.co.glr.hr.commission.QuotationDisplayNameEligibility's Javadoc) — never a second,
        // independently-drifting copy of that rule.
        requireEligibleDisplayEmployeeId(printedByDisplayId);
        requireEligibleDisplayEmployeeId(salesRepDisplayId);
    }

    private void requireEligibleDisplayEmployeeId(Long employeeId) {
        if (employeeId == null) {
            return;
        }
        if (!requests.isEligibleQuotationDisplayName(employeeId, th.co.glr.hr.auth.DivisionAccessPolicy.SALES_DIVISION_CODE)) {
            throw new ApiException(HttpStatus.BAD_REQUEST,
                "พนักงานที่เลือกไม่สามารถแสดงเป็นผู้พิมพ์หรือพนักงานขายในคำขอราคาได้");
        }
    }

    private void validateItems(List<PricingRequestItemRequest> items) {
        for (int i = 0; i < items.size(); i++) {
            PricingRequestItemRequest item = items.get(i);
            if (!QuantityType.isValid(item.quantityType())) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "ไม่รองรับประเภทจำนวน '" + item.quantityType() + "'");
            }
            // V185: requestedUnitBasis is no longer @NotBlank on the DTO — #resolveItems always derives it to PER_PIECE
            // for every item from here on, so a null here (the new form's only payload shape) is not an error.
            if (item.requestedUnitBasis() != null && !UnitBasis.isValid(item.requestedUnitBasis())) {
                throw new ApiException(HttpStatus.BAD_REQUEST,
                    "ไม่รองรับ requestedUnitBasis '" + item.requestedUnitBasis() + "'");
            }
            if (!isProductIdentified(item.sourceTicketItemId(), item.productId(), item.model(), item.productDescription())) {
                throw new ApiException(HttpStatus.BAD_REQUEST, identityErrorMessage(i));
            }
        }
    }

    /**
     * Direct-deal-form parity: every field the direct-deal
     * quotation form (see {@code frontend/src/features/quotations/QuotationItemRow.jsx}) marks required
     * is required here too — model/color/texture/size/thicknessMm/sqmPerPiece/piecesPerBox/a
     * quantity for the item's own quantityMode. Deliberately NOT required (mirrors the direct-deal
     * form's own optional fields): brand, productCode, originCountry, leadTimeMin/MaxDays. There is
     * no price field of any kind here — CEO pricing is a later phase, not this one.
     *
     * <p>Mirrors {@code DealQuotationService#requireItemComplete} field-for-field, minus the price
     * branch (perSqm/unitPrice) that method has and this one never will, and reuses its exact Thai
     * field labels so a rep sees the SAME wording on both forms.
     */
    // ORIGIN_COUNTRY_OPTIONS' own sentinel code (quotationMeta.js)
    // for "the rep typed a country not on the fixed list" — a literal Thai string, not an ISO/'ZZ'
    // code (that convention belongs to a DIFFERENT list, price_catalog.factories.country).
    private static final String ORIGIN_COUNTRY_OTHER = "อื่นๆ";

    private void requireItemFieldsComplete(int rowNumber, PricingRequestItemRequest item) {
        List<String> missing = new ArrayList<>();
        if (!hasText(item.model())) missing.add("รุ่น");
        if (!hasText(item.color())) missing.add("สี");
        if (!hasText(item.texture())) missing.add("ผิว");
        if (!hasText(item.size())) missing.add("ขนาด");
        if (item.thicknessMm() == null || item.thicknessMm().signum() <= 0) missing.add("ความหนา");
        if (item.piecesPerBox() == null || item.piecesPerBox() < 1) missing.add("จำนวนแผ่นต่อกล่อง");
        if (item.sqmPerPiece() == null || item.sqmPerPiece().signum() <= 0) missing.add("ตร.ม./แผ่น");
        if (!hasItemQuantity(item.quantityMode(), item.areaSqm(), item.piecesInput())) missing.add("จำนวน");
        // Stock lines (V194, R7): โรงงาน / ประเทศต้นทาง / ระยะเวลานำเข้า are hidden and NOT required for a stock line
        // - per line, so an import line on the same request is still held to them.
        boolean stockLine = item.stockSource() != null;
        // ประเทศต้นทาง is required on the PCR form (unlike the direct-deal quotation, where it
        // stays optional — DealQuotationRequests.ItemInput).
        if (stockLine) {
            // nothing import-only to require
        } else if (!hasText(item.originCountry())) {
            missing.add("ประเทศต้นทาง");
        } else if (ORIGIN_COUNTRY_OTHER.equals(item.originCountry().trim()) && !hasText(item.originCountryOther())) {
            // อื่นๆ needs the typed name too.
            missing.add("ชื่อประเทศต้นทาง (อื่นๆ)");
        }
        // ระยะเวลานำเข้า is NOT required on a pricing request: import gives the time — the PCR form
        // does not show the field, sends the origin's default when there is one (null for อื่นๆ),
        // and import adjusts it through the lead-time change flow. The quotation still requires it at its own submit
        // (DealQuotationService#requireEveryTileItemHasALeadTime). min <= max still holds when
        // both are sent, and a half pair (one end only) is refused: both or neither.
        if (!stockLine && (item.leadTimeMinDays() == null) != (item.leadTimeMaxDays() == null)) {
            throw new ApiException(HttpStatus.BAD_REQUEST,
                "รายการที่ " + (rowNumber + 1) + ": ระยะเวลานำเข้าต้องระบุทั้งต่ำสุดและสูงสุด หรือเว้นว่างทั้งคู่");
        }
        if (!stockLine && item.leadTimeMinDays() != null && item.leadTimeMaxDays() != null
                && item.leadTimeMinDays() > item.leadTimeMaxDays()) {
            throw new ApiException(HttpStatus.BAD_REQUEST,
                "รายการที่ " + (rowNumber + 1) + ": ระยะเวลานำเข้าต่ำสุดต้องไม่มากกว่าสูงสุด");
        }
        if (!missing.isEmpty()) {
            throw new ApiException(HttpStatus.BAD_REQUEST,
                "รายการที่ " + (rowNumber + 1) + ": ขาด " + String.join(", ", missing));
        }
    }

    /** Mirrors DealQuotationService#hasQuantity exactly — AREA is the default reading of any blank/other
     * quantityMode, matching WastageCalculator.Input's own Javadoc. */
    private boolean hasItemQuantity(String quantityMode, BigDecimal areaSqm, Integer piecesInput) {
        if (WastageCalculator.QUANTITY_MODE_PIECES.equals(quantityMode)) {
            return piecesInput != null && piecesInput >= 1;
        }
        return areaSqm != null && areaSqm.signum() > 0;
    }

    /** V185: the piece unit label a PER_PIECE pricing-request line prints — mirrors
     * th.co.glr.hr.dealquotation.DealQuotationLines#TILE_UNIT_TH verbatim; duplicated here rather than exposed
     * cross-package, the same deliberate small-duplication convention this class already uses for SALES_ROLES/ IMPORT_ROLES. */
    private static final String PIECE_UNIT_LABEL = "แผ่น";

    /**
     * Validates every item is complete ({@link
     * #requireItemFieldsComplete}) and DERIVES {@code requestedQty}/{@code requestedQtySqm}/
     * {@code requestedUnit}/{@code requestedUnitBasis} — Sales no longer types a quantity or unit
     * directly, the form only collects the tile fields below, exactly like a direct-deal
     * quotation's TILE row.
     *
     * <p>Reuses {@code WastageCalculator.calculate} — the SAME arithmetic core the direct-deal
     * quotation uses — rather than re-implementing wastage/box-rounding math a second time. It
     * takes a price ({@code unitPrice}) as a required argument with no price-free overload, so this
     * calls it with {@link BigDecimal#ZERO} and a null discount and reads only the PIECE-count
     * results ({@code piecesFinal}/{@code piecesBeforeWastage}/{@code piecesAfterWastage}/
     * {@code boxes}) back off the {@link WastageCalculator.Result} — the same device {@code
     * DealQuotationService#calculateLine} cannot use for ITS preview (that path unconditionally
     * REQUIRES a positive price, so the direct-deal calculate-line preview cannot be reused here
     * either).
     *
     * <p>{@code requestedQtySqm} reuses {@link WastageCalculator#sqmQuantityFromPieces} — {@code
     * round2(piecesFinal x sqmPerPiece)} — verbatim.
     *
     * <p>Does NOT resolve a catalog-geometry fallback for {@code sqmPerPiece} the way {@code
     * DealQuotationService#resolveSqmPerPiece} does for a catalog pick with no {@code sqm_per_piece}
     * of its own (step 1 of that method: "the item's own sqmPerPiece, if Sales supplied one" is
     * always what a real caller sends, because the reused {@code QuotationItemRow} component
     * always resolves and patches {@code sqmPerPiece} onto the row before it is ever submitted —
     * see that component's own {@code resolveTileSqmPerPiece}). {@link #requireItemFieldsComplete}
     * simply requires a positive value be present; a row whose catalog pick resolves nothing and
     * whose size does not parse is rejected with "ขาด ตร.ม./แผ่น", the same outcome the direct-deal
     * form gives in that case.
     */
    private List<PricingRequestItemRequest> resolveItems(List<PricingRequestItemRequest> items) {
        List<PricingRequestItemRequest> resolved = new ArrayList<>(items.size());
        // The master factory names are read once per save, lazily (only if some line typed a factory).
        List<List<String>> masterNames = new ArrayList<>(1);
        java.util.function.Supplier<List<String>> masters = () -> {
            if (masterNames.isEmpty()) {
                masterNames.add(requests.findMasterFactoryNames());
            }
            return masterNames.get(0);
        };
        for (int i = 0; i < items.size(); i++) {
            resolved.add(resolveItem(i, items.get(i), masters));
        }
        return resolved;
    }

    private PricingRequestItemRequest resolveItem(int rowNumber, PricingRequestItemRequest rawItem,
                                                  java.util.function.Supplier<List<String>> masterFactoryNames) {
        // Stock lines (V194): an unknown source is a caller-fixable 400, not a CHECK-constraint 500. A blank source
        // normalizes to null (สั่งนำเข้า).
        String stockSource = hasText(rawItem.stockSource()) ? rawItem.stockSource().trim() : null;
        if (stockSource != null && !STOCK_IN_THAILAND.equals(stockSource)) {
            throw new ApiException(HttpStatus.BAD_REQUEST,
                "รายการที่ " + (rowNumber + 1) + ": ไม่รองรับแหล่งที่มาของสินค้า '" + rawItem.stockSource() + "'");
        }
        PricingRequestItemRequest item = java.util.Objects.equals(stockSource, rawItem.stockSource()) ? rawItem
            : withStockSource(rawItem, stockSource);
        requireItemFieldsComplete(rowNumber, item);
        // Mirrors DealQuotationRequests.ItemInput/tileInputFromRow's own "blank quantityMode reads as AREA" default
        // (WastageCalculator.calculate itself requires the literal string).
        String quantityMode = hasText(item.quantityMode())
            ? item.quantityMode() : WastageCalculator.QUANTITY_MODE_AREA;
        boolean roundToFullBox = item.roundToFullBox() == null || item.roundToFullBox();
        WastageCalculator.Result result;
        try {
            result = WastageCalculator.calculate(new WastageCalculator.Input(
                item.sqmPerPiece(), quantityMode, item.areaSqm(), item.piecesInput(),
                item.wastageMode(), item.wastageValue(), item.piecesPerBox(),
                BigDecimal.ZERO, null, roundToFullBox));
        } catch (IllegalArgumentException | ArithmeticException e) {
            throw new ApiException(HttpStatus.BAD_REQUEST,
                "รายการที่ " + (rowNumber + 1) + ": ข้อมูลรายการไม่ถูกต้อง: " + e.getMessage());
        }
        // The calculation can still derive ZERO pieces -- every fraction of a piece rounds UP, so
        // a positive AREA gives at least 1, but a zero/absent quantity (or a pieces/ตร.ม. that
        // rounds to 0.00) does not -- and 0 violates the
        // chk_pricing_request_item_qty constraint (requested_qty > 0), which would otherwise reach the
        // repository as a raw DataIntegrityViolationException (500) instead of a caller-fixable
        // 400. Caught here, before that INSERT, with the same per-row Thai message shape as every
        // other requireItemFieldsComplete/WastageCalculator failure in this method.
        if (result.piecesFinal() < 1) {
            throw new ApiException(HttpStatus.BAD_REQUEST,
                "รายการที่ " + (rowNumber + 1) + ": จำนวนที่คำนวณได้เป็น 0 ชิ้น กรุณาระบุจำนวนหรือขนาดให้มากขึ้น");
        }
        BigDecimal requestedQty = BigDecimal.valueOf(result.piecesFinal());
        BigDecimal requestedQtySqm = item.sqmPerPiece() != null && item.sqmPerPiece().signum() > 0
            ? WastageCalculator.sqmQuantityFromPieces(result.piecesFinal(), item.sqmPerPiece())
            : null;
        // originCountryOther is only ever meaningful under the "อื่นๆ" sentinel —
        // requireItemFieldsComplete above already refused a blank one THERE, so the only
        // normalization left is the other direction: a value sent for any OTHER origin_country
        // (or none at all) is cleared rather than persisted, so it can never linger stale under a
        // country it was not actually typed for.
        String originCountryOther = ORIGIN_COUNTRY_OTHER.equals(item.originCountry())
            ? item.originCountryOther() : null;
        // A stock line is never imported (walk 4): whatever import-only inputs a client sent are not stored,
        // or the quotation would print an import lead time for goods already in Thailand.
        boolean stockLine = stockSource != null;
        String originCountry = stockLine ? null : item.originCountry();
        Integer leadTimeMinDays = stockLine ? null : item.leadTimeMinDays();
        Integer leadTimeMaxDays = stockLine ? null : item.leadTimeMaxDays();
        if (stockLine) {
            originCountryOther = null;
        }
        // The deal form's one brand+factory field can hold free text ("Padana marmoker"); only a
        // master factory name may be stored, else costing 422s. Unknown -> blank, Import picks it.
        String typedFactory = hasText(item.factory()) ? item.factory().trim() : null;
        String factory = typedFactory == null ? null : masterFactoryNames.get().stream()
            .filter(name -> name.trim().equalsIgnoreCase(typedFactory)).findFirst().orElse(null);
        return new PricingRequestItemRequest(
            item.sourceTicketItemId(), item.productId(), item.variantId(), item.brand(), item.model(),
            item.productDescription(), item.color(), item.texture(), item.size(), factory,
            requestedQty, requestedQtySqm, PIECE_UNIT_LABEL, UnitBasis.PER_PIECE, item.quantityType(),
            item.targetDeliveryDate(), item.deliveryLocation(), item.specialRequirement(),
            item.productCode(), item.thicknessMm(), item.sqmPerPiece(), quantityMode, item.areaSqm(),
            item.piecesInput(), item.wastageMode(), item.wastageValue(), item.piecesPerBox(),
            item.sqmPerBox(), roundToFullBox, originCountry, leadTimeMinDays,
            leadTimeMaxDays, result.piecesBeforeWastage(), result.piecesAfterWastage(),
            result.boxes(), originCountryOther, stockSource,
            requestedCurrency(rowNumber, item.requestedCurrency()),
            requestedPriceUnitBasis(item.requestedPriceUnitBasis()));
    }

    /**
     * The currency Sales asks the factory to quote in. Blank = legacy/unspecified
     * (null). No shared currency list exists to check against (FX tracks five but any ISO-4217 code
     * can be quoted), so this only enforces the shape: three letters, stored upper-case.
     */
    private static String requestedCurrency(int rowNumber, String raw) {
        if (!hasText(raw)) {
            return null;
        }
        String code = raw.trim().toUpperCase();
        if (!code.matches("[A-Z]{3}")) {
            throw new ApiException(HttpStatus.BAD_REQUEST,
                "รายการที่ " + (rowNumber + 1) + ": สกุลเงินไม่ถูกต้อง '" + raw + "'");
        }
        return code;
    }

    /** CR-1: the price unit Sales asks for, normalized to the shared unit-basis vocabulary. */
    private static String requestedPriceUnitBasis(String raw) {
        return hasText(raw) ? UnitBasis.canonicalize(raw, "หน่วยราคา") : null;
    }

    private static PricingRequestItemRequest withStockSource(PricingRequestItemRequest i, String stockSource) {
        return new PricingRequestItemRequest(
            i.sourceTicketItemId(), i.productId(), i.variantId(), i.brand(), i.model(),
            i.productDescription(), i.color(), i.texture(), i.size(), i.factory(), i.requestedQty(),
            i.requestedQtySqm(), i.requestedUnit(), i.requestedUnitBasis(), i.quantityType(),
            i.targetDeliveryDate(), i.deliveryLocation(), i.specialRequirement(), i.productCode(),
            i.thicknessMm(), i.sqmPerPiece(), i.quantityMode(), i.areaSqm(), i.piecesInput(),
            i.wastageMode(), i.wastageValue(), i.piecesPerBox(), i.sqmPerBox(), i.roundToFullBox(),
            i.originCountry(), i.leadTimeMinDays(), i.leadTimeMaxDays(), i.piecesBeforeWastage(),
            i.piecesAfterWastage(), i.boxes(), i.originCountryOther(), stockSource,
            i.requestedCurrency(), i.requestedPriceUnitBasis());
    }

    // ── Reconstruct the top-level request record with a RESOLVED items list, so
    // PricingRequestRepository's create/updateDraft/createCustomerChangeRevision — which still
    // read request.items() themselves — persist the derived quantities instead of whatever
    // (optional, ignored) requestedQty/Unit/Basis the client sent. Kept as three small
    // overloads rather than widening those repository methods' signatures, which would break every
    // existing hand-wired `new PricingRequestRepository(jdbc)` test call site. ──────────────────
    // Every withResolvedItems overload below must pass the header-term fields through
    // EXPLICITLY (not rely on a compat constructor default), the same trap as the item-level
    // factory/variantId fields. Reconstructing via a compat constructor here would silently NULL out
    // paymentTermMode/creditDays/validityDays/printedByDisplayId/salesRepDisplayId/deptCode/
    // unitCode/omitContactHonorific on every create/update/customer-change-revision.
    private CreatePricingRequestRequest withResolvedItems(CreatePricingRequestRequest request,
                                                          List<PricingRequestItemRequest> items) {
        return new CreatePricingRequestRequest(request.recipientType(), request.recipientContactId(),
            request.recipientLabel(), request.requiredDate(), request.customerTargetPrice(),
            request.targetCurrency(), request.note(), request.clientRequestId(),
            request.paymentTermMode(), request.creditDays(), request.validityDays(),
            request.printedByDisplayId(), request.salesRepDisplayId(), request.deptCode(),
            request.unitCode(), request.omitContactHonorific(), items, request.partyId(), request.ownerEmployeeId());
    }

    private UpdatePricingRequestRequest withResolvedItems(UpdatePricingRequestRequest request,
                                                          List<PricingRequestItemRequest> items) {
        return new UpdatePricingRequestRequest(request.recipientType(), request.recipientContactId(),
            request.recipientLabel(), request.requiredDate(), request.customerTargetPrice(),
            request.targetCurrency(), request.note(),
            request.paymentTermMode(), request.creditDays(), request.validityDays(),
            request.printedByDisplayId(), request.salesRepDisplayId(), request.deptCode(),
            request.unitCode(), request.omitContactHonorific(), items);
    }

    private CustomerChangeRevisionRequest withResolvedItems(CustomerChangeRevisionRequest request,
                                                            List<PricingRequestItemRequest> items) {
        return new CustomerChangeRevisionRequest(request.revisionReason(), request.clientRequestId(),
            request.recipientType(), request.recipientContactId(), request.recipientLabel(),
            request.requiredDate(), request.customerTargetPrice(), request.targetCurrency(),
            request.note(),
            request.paymentTermMode(), request.creditDays(), request.validityDays(),
            request.printedByDisplayId(), request.salesRepDisplayId(), request.deptCode(),
            request.unitCode(), request.omitContactHonorific(), items);
    }

    /** Shared identity predicate for product identity: an item must actually name a product somehow — an existing
     * deal line, a catalog reference, a model name, or a dedicated product description. */
    private static boolean isProductIdentified(Long sourceTicketItemId, Long productId, String model, String productDescription) {
        return sourceTicketItemId != null || productId != null || hasText(model) || hasText(productDescription);
    }

    private String validateClientRequestId(String clientRequestId) {
        if (!hasText(clientRequestId)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "clientRequestId ต้องเป็น UUID");
        }
        try {
            return UUID.fromString(clientRequestId).toString();
        } catch (IllegalArgumentException e) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "clientRequestId ต้องเป็น UUID");
        }
    }

    /** The actor's own request already created under this clientRequestId, if any (AddOnPricingRequestService's retry guard). */
    public java.util.Optional<PricingRequestDetailDto> findOwnByClientRequestId(String clientRequestId, UserPrincipal actor) {
        PricingRequestSummaryDto existing = existingForClientRequest(actor.id(), validateClientRequestId(clientRequestId));
        return existing == null ? java.util.Optional.empty() : java.util.Optional.of(detail(existing.id()));
    }

    private PricingRequestSummaryDto existingForClientRequest(long requestedBy, String clientRequestId) {
        var existing = requests.findByClientRequestId(requestedBy, clientRequestId);
        return existing == null ? null : existing.orElse(null);
    }

    private PricingRequestSummaryDto requireSameTicket(PricingRequestSummaryDto existing, Long ticketId) {
        if (!java.util.Objects.equals(existing.ticketId(), ticketId)) {
            throw new ApiException(HttpStatus.CONFLICT,
                "clientRequestId นี้ถูกใช้ไปแล้วกับงานอื่น");
        }
        return existing;
    }

    private static boolean hasText(String value) {
        return value != null && !value.isBlank();
    }

    private static String identityErrorMessage(int zeroBasedIndex) {
        return "รายการที่ " + (zeroBasedIndex + 1)
            + ": ต้องระบุสินค้าที่ต้องการเสนอราคา (เลือกจากรายการในงาน หรือระบุรุ่น/รายละเอียด)";
    }

    /** A named contractor must be on this deal, still in the running, and in the role the request is addressed to. */
    private void validateParty(long ticketId, Long partyId, String recipientType) {
        if (partyId == null) {
            return;
        }
        PricingRequestRepository.RequestParty party = requests.findParty(ticketId, partyId)
            .orElseThrow(() -> new ApiException(HttpStatus.BAD_REQUEST, "ไม่พบผู้รับเหมารายนี้ในงาน"));
        if (!party.role().equals(recipientType)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ผู้รับคำขอราคาไม่ตรงกับรายที่เลือก");
        }
        if (Set.of("NOT_AWARDED", "WITHDRAWN", "AWARDED_SPLIT").contains(party.status())) {
            throw new ApiException(HttpStatus.CONFLICT, "ผู้รับเหมารายนี้ไม่ได้อยู่ในการประมูลแล้ว จึงขอราคาให้ไม่ได้");
        }
    }

    /** Part 2 of the review-remediation plan: a recipientContactId must belong to the SAME customer as the deal
     * itself — otherwise a pricing request on Customer A's deal could name Customer B's contact, which would later
     * put the wrong recipient on a quotation.
     *
     * <p>{@code partyId}: a request for one contractor takes THAT contractor's contacts, not the deal customer's. */
    private void validateRecipientContactBelongsToCustomer(Long recipientContactId, TicketSummaryDto ticket, Long partyId) {
        if (recipientContactId == null || ticket == null) {
            return;
        }
        Long customerId = partyId == null ? ticket.customerId()
            : requests.findParty(ticket.id(), partyId).map(PricingRequestRepository.RequestParty::customerId).orElse(null);
        if (customerId == null) {
            return;
        }
        ContactDto contact = contacts.findById(recipientContactId).orElse(null);
        if (contact == null || contact.customerId() != customerId) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ผู้รับที่เลือกไม่ได้อยู่ในลูกค้าของงานนี้");
        }
    }

    private void validateCurrency(String currency) {
        if (currency == null || currency.isBlank()) {
            return;
        }
        if (currency.trim().length() != 3) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "targetCurrency ต้องเป็นรหัสสกุลเงิน 3 ตัวอักษร");
        }
    }

    private void validateRecipientIdentifiable(Long recipientContactId, String recipientLabel) {
        if (recipientContactId == null && (recipientLabel == null || recipientLabel.isBlank())) {
            throw new ApiException(HttpStatus.BAD_REQUEST,
                "ต้องระบุผู้รับคำขอราคา (recipientContactId หรือ recipientLabel)");
        }
    }

    private void validateSourceItemsBelongToTicket(Long ticketId, List<PricingRequestItemRequest> items) {
        List<Long> validItemIds = ticketId == null ? List.of() : requests.findItemIdsForTicket(ticketId);
        for (PricingRequestItemRequest item : items) {
            Long sourceTicketItemId = item.sourceTicketItemId();
            if (sourceTicketItemId != null && !validItemIds.contains(sourceTicketItemId)) {
                throw new ApiException(HttpStatus.BAD_REQUEST,
                    "sourceTicketItemId " + sourceTicketItemId + " ไม่ได้เป็นของงาน " + ticketId);
            }
        }
    }
}
