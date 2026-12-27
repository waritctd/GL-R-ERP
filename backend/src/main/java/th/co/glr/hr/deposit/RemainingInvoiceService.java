package th.co.glr.hr.deposit;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import th.co.glr.hr.documentchain.DocumentChainRules;
import th.co.glr.hr.auth.UserPrincipal;
import th.co.glr.hr.common.ApiException;
import th.co.glr.hr.common.ThaiText;
import th.co.glr.hr.notification.DealNoticeText;
import th.co.glr.hr.notification.NotificationRepository;
import th.co.glr.hr.ticket.TicketEventKind;
import th.co.glr.hr.ticket.TicketRepository;
import th.co.glr.hr.ticket.TicketSummaryDto;

/**
 * The STORED ใบแจ้งหนี้ส่วนที่เหลือ ({@code sales.remaining_invoice}) —
 * DRAFT → ISSUED → SUPERSEDED, minted on the shared {@code sales.document_sequence} (doc_type
 * {@code AR_GLR}, format {@code GLR<yy><5-digit seq>}, versioned {@code -<n>} suffix).
 *
 * <p><b>This class computes NOTHING new.</b> Every content rule (which quotation qualifies, where
 * items/the deposit deduction come from, VAT, the 22-row/6-note capacity ceilings, the negative-net
 * refusal) is {@link DepositNoticeService}'s own {@code resolveRemainingInvoice} pipeline, reused
 * here through the package-private {@link DepositNoticeService#resolveRemainingInvoiceSnapshot}
 * wrapper — the same one the stateless preview ({@code getRemainingInvoiceOptions}/
 * {@code getRemainingInvoiceXlsx}) already runs through. This class only decides WHEN to freeze
 * that computation's output into a durable row (create/update a DRAFT) and WHEN to mint a real
 * number over it (issue), then renders an already-issued document straight from its own frozen
 * snapshot ({@link #toRenderable}) rather than ever recomputing it live.
 *
 * <p><b>Authorisation is likewise not reinvented here</b> —
 * create/update/issue/revise/delete all go through {@link
 * DepositNoticeService#requireDepositNoticeIssueGate}, EXACTLY the predicate {@link
 * DepositNoticeService#issue} itself uses to gate issuing the sibling deposit-notice document
 * (sales-role + ticket-ownership); read/list/download go through {@link
 * DepositNoticeService#requireTicketViewer}, the existing viewer gate. Neither role set is copied
 * into this class — both are called on the {@link DepositNoticeService} instance directly.
 */
@Service
public class RemainingInvoiceService {

    private static final ZoneId BANGKOK = ZoneId.of("Asia/Bangkok");

    private final RemainingInvoiceRepository stored;
    private final DepositNoticeService depositNoticeService;
    private final TicketRepository tickets;
    private final RemainingInvoicePdfRenderer renderer;
    private final NotificationRepository notifications;

    public RemainingInvoiceService(RemainingInvoiceRepository stored, DepositNoticeService depositNoticeService,
            TicketRepository tickets, RemainingInvoicePdfRenderer renderer, NotificationRepository notifications) {
        this.stored = stored;
        this.depositNoticeService = depositNoticeService;
        this.tickets = tickets;
        this.renderer = renderer;
        this.notifications = notifications;
    }

    // ── Reads (viewer gate) ──────────────────────────────────────────────────────────────────

    public List<RemainingInvoiceDocumentDto> list(long ticketId, UserPrincipal actor) {
        depositNoticeService.requireTicketViewer(ticketId, actor);
        return withPaid(ticketId, stored.findByTicket(ticketId));
    }

    /** Display only: the pooled balance money goes to ISSUED partial and round notices, lowest base_number first
     * (the order BillingNoteRepository's outstanding uses). Nothing is stored. */
    private List<RemainingInvoiceDocumentDto> withPaid(long ticketId, List<RemainingInvoiceDocumentDto> rows) {
        java.util.Map<Long, BigDecimal> paidById = new java.util.HashMap<>();
        BigDecimal pool = stored.pooledBalanceMoney(ticketId).max(BigDecimal.ZERO);
        for (RemainingInvoiceDocumentDto d : rows.stream()
                .filter(d -> "ISSUED".equals(d.status()) && isNonPayable(d) && d.baseNumber() != null)
                .sorted(java.util.Comparator.comparing(RemainingInvoiceDocumentDto::baseNumber)).toList()) {
            BigDecimal paid = pool.min(nz(d.grandTotal()));
            paidById.put(d.id(), paid);
            pool = pool.subtract(paid);
        }
        return rows.stream().map(d -> paidById.containsKey(d.id())
            ? d.withPaid(paidById.get(d.id()), nz(d.grandTotal()).subtract(paidById.get(d.id()))) : d).toList();
    }

    public RemainingInvoiceDocumentDto get(long id, UserPrincipal actor) {
        RemainingInvoiceDocumentDto doc = requireStored(id);
        depositNoticeService.requireTicketViewer(doc.ticketId(), actor);
        return doc;
    }

    /** Renders THIS document's own frozen snapshot — never a live recompute, and available regardless of status (a
     * DRAFT downloads its own in-progress content for review; an ISSUED or SUPERSEDED copy downloads exactly what
     * was actually issued). See #toRenderable. */
    public byte[] file(long id, UserPrincipal actor) {
        RemainingInvoiceDocumentDto doc = requireStored(id);
        depositNoticeService.requireTicketViewer(doc.ticketId(), actor);
        try {
            return renderer.toXls(toRenderable(doc));
        } catch (Exception e) {
            throw new ApiException(HttpStatus.INTERNAL_SERVER_ERROR, "สร้างไฟล์ Excel ไม่สำเร็จ: " + e.getMessage());
        }
    }

    /** The download sheet's choice, remembered for this invoice: writers only (see DepositNoticeService#saveBundleSelection). */
    @Transactional
    public void saveBundleSelection(long id, UserPrincipal actor, DocumentBundle.Selection selection) {
        RemainingInvoiceDocumentDto doc = requireStored(id);
        depositNoticeService.saveBundleSelection("REMAINING_INVOICE", id, doc.ticketId(), actor, selection);
    }

    /** What the download sheet should show for this invoice: the remembered choice, else the defaults. */
    public DocumentBundle.Selection bundleSelection(long id, UserPrincipal actor) {
        RemainingInvoiceDocumentDto doc = requireStored(id);
        depositNoticeService.requireTicketViewer(doc.ticketId(), actor);
        return depositNoticeService.bundleSelection("REMAINING_INVOICE", id, doc.ticketId(), actor);
    }

    /** The same frozen snapshot as a PDF of the invoice alone (no bundled PO / quotation). */
    public byte[] getPdf(long id, UserPrincipal actor) {
        RemainingInvoiceDocumentDto doc = requireStored(id);
        depositNoticeService.requireTicketViewer(doc.ticketId(), actor);
        try {
            return renderer.toPdf(toRenderable(doc));
        } catch (ApiException e) {
            throw e;
        } catch (Exception e) {
            throw new ApiException(HttpStatus.INTERNAL_SERVER_ERROR, "สร้างไฟล์ PDF ไม่สำเร็จ: " + e.getMessage());
        }
    }

    /** The same frozen snapshot as {@link #file}, as a PDF. */
    public DocumentBundle.Result getPdfBundle(long id, UserPrincipal actor) {
        RemainingInvoiceDocumentDto doc = requireStored(id);
        depositNoticeService.requireTicketViewer(doc.ticketId(), actor);
        try {
            return depositNoticeService.bundled(renderer.toPdf(toRenderable(doc)), doc.ticketId(), doc.reference(),
                actor, "REMAINING_INVOICE", id);
        } catch (ApiException e) {
            throw e;
        } catch (Exception e) {
            throw new ApiException(HttpStatus.INTERNAL_SERVER_ERROR, "สร้างไฟล์ PDF ไม่สำเร็จ: " + e.getMessage());
        }
    }

    // ── Writes (deposit-notice issue gate) ──────────────────────────────────────────────────

    /** Snapshots the EXISTING resolution ({@code quotationId} optional — {@code null} picks the
     * newest qualifying quotation, exactly as the stateless preview does) into a new DRAFT row.
     * Refuses (409) whatever the stateless preview would refuse — no qualifying source, a negative
     * net, over item/note capacity — and refuses (409) a second live (DRAFT or ISSUED) row on this
     * DEAL up front, as a clear message rather than a raw constraint violation. That refusal is
     * also a REAL database invariant (V188's {@code ux_remaining_invoice_ticket_draft}/{@code
     * _issued}, one row of each status per {@code ticket_id} — not per chain), so a race that slips
     * past the checks below still cannot leave two live rows; {@code insertDraft}'s own {@link
     * DataIntegrityViolationException} is caught and mapped to the same 409 {@link #revise} already
     * maps its own race to, rather than surfacing an unmapped 500. */
    @Transactional
    public RemainingInvoiceDocumentDto createDraft(long ticketId, RemainingInvoiceDraftRequest req, UserPrincipal actor) {
        depositNoticeService.requireDepositNoticeIssueGate(ticketId, actor);
        depositNoticeService.ensureOrderConfirmed(ticketId, actor); // before the row lock: the confirm takes advisory then row
        // Row lock before the state is read: an undo of the order confirmation (DealQuotationService#undoOrderConfirmation)
        // holds it, so a concurrent create sees the deal after the undo, not before. Row lock only: no lock order reversed.
        tickets.lockTicketForUpdate(ticketId);

        DepositNoticeService.RemainingInvoiceSnapshot snap =
            depositNoticeService.resolveRemainingInvoiceSnapshot(ticketId, req == null ? null : req.quotationId(), actor,
                null, req == null ? IssueNames.Choice.KEEP : req.nameChoice());
        depositNoticeService.requireActiveLifecycle(snap.ticketSummary());
        requirePrerequisites(snap.ticketSummary());
        DepositNoticeService.ResolvedRemainingInvoice resolved = snap.resolved();
        if (resolved.blockingReason() != null) {
            throw new ApiException(HttpStatus.CONFLICT, resolved.blockingReason());
        }

        // The quotation actually used: a caller-supplied id, or the default (newest qualifying). With no qualifying
        // legacy quotation there is none to store, whatever id the caller sent (the quotation page sends its direct
        // quotation's): the invoice joins the same NULL chain the deal page's does.
        Long quotationId = DepositNoticeService.storedQuotationId(resolved, req == null ? null : req.quotationId());

        List<RemainingInvoiceDocumentDto> existingForTicket = stored.findByTicket(ticketId);
        Long roundId = req == null ? null : req.deliveryRequestId();
        // spec 0029 rule 7: a round invoice is a partial notice filled in from its round
        boolean partial = roundId != null || (req != null && Boolean.TRUE.equals(req.partial()));
        Integer roundNo = roundId == null ? null : stored.sentRoundNo(ticketId, roundId).orElseThrow(
            () -> new ApiException(HttpStatus.CONFLICT, "ออกใบแจ้งหนี้ตามคำขอได้เฉพาะคำขอส่งของที่ส่งให้คลังแล้ว"));
        if (roundId != null && existingForTicket.stream().anyMatch(d -> roundId.equals(d.deliveryRequestId())
                && ("DRAFT".equals(d.status()) || "ISSUED".equals(d.status())))) {
            throw new ApiException(HttpStatus.CONFLICT, "รอบส่งนี้มีใบแจ้งหนี้ (ร่างหรือออกแล้ว) อยู่แล้ว กรุณาเปิดใบเดิมแล้วแก้ไข");
        }
        List<RemainingInvoiceDraftRequest.PartialPick> picks = req == null ? null : req.lines();
        if (roundId != null && (picks == null || picks.isEmpty())) {
            // no picks sent: start at the round's quantities (the dialog sends them itself, after showing what did not match)
            picks = depositNoticeService.roundPicks(ticketId, roundId, depositNoticeService.partialLines(ticketId, quotationId, resolved, java.util.Set.of()))
                .qty().entrySet().stream().map(e -> new RemainingInvoiceDraftRequest.PartialPick(e.getKey(), e.getValue())).toList();
        }
        if (partial && (picks == null || picks.isEmpty())) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "กรุณาเลือกรายการที่ต้องการเรียกเก็บอย่างน้อย 1 รายการ");
        }
        if (roundId == null && !partial && existingForTicket.stream().anyMatch(d -> "ISSUED".equals(d.status()) && isNonPayable(d))) {
            throw new ApiException(HttpStatus.CONFLICT, ROUND_BILLED);
        }
        // partial notices stand side by side, so only a live DRAFT blocks another one
        boolean sameChainLive = !partial && existingForTicket.stream()
            .anyMatch(d -> ("DRAFT".equals(d.status()) || "ISSUED".equals(d.status()))
                && Objects.equals(d.customerQuotationId(), quotationId) && Objects.equals(d.deliveryRequestId(), roundId));
        if (sameChainLive) {
            throw new ApiException(HttpStatus.CONFLICT,
                "งานนี้มีใบแจ้งหนี้ส่วนที่เหลือ (ร่างหรือออกแล้ว) สำหรับใบเสนอราคานี้อยู่แล้ว");
        }
        // ONE live remaining invoice per DEAL, not per chain: a DRAFT for a DIFFERENT quotation
        // chain is also refused, even though issuing it would be legal (issue() supersedes any
        // other ISSUED sibling regardless of chain, see below). What this blocks is two unresolved
        // DRAFTS on the same deal at once; an ISSUED sibling of a different chain is fine to draft
        // against (that IS the "new chain replaces the old one" flow) -- sameChainLive above already
        // refuses re-drafting the SAME chain's own ISSUED/DRAFT row.
        boolean anotherDraftLive = existingForTicket.stream()
            .anyMatch(d -> "DRAFT".equals(d.status()) && (partial || !(Objects.equals(d.customerQuotationId(), quotationId)
                && Objects.equals(d.deliveryRequestId(), roundId))));
        if (anotherDraftLive) {
            throw new ApiException(HttpStatus.CONFLICT,
                "งานนี้มีร่างใบแจ้งหนี้ส่วนที่เหลืออยู่แล้ว (ใบเสนอราคาหรือคำขอส่งของอื่น) กรุณาออกหรือลบร่างเดิมก่อน");
        }

        List<RemainingInvoiceItemDto> items = resolved.items();
        BigDecimal depositAmount = nz(resolved.depositAmount());
        List<String> notes = req != null && req.notes() != null ? req.notes() : defaultNotes();

        BigDecimal itemsTotal = resolved.itemsTotal();
        BigDecimal typedTotal = req == null ? null : req.typedTotal();
        DepositNoticeService.RemainingInvoiceMoney partialMoney = null;
        if (partial) {
            PartialBuild pb = buildPartial(ticketId, quotationId, java.util.Set.of(), resolved, picks, typedTotal);
            items = pb.items(); itemsTotal = pb.itemsTotal(); depositAmount = pb.deposit(); partialMoney = pb.money();
            if (roundId != null) {
                notes = new java.util.ArrayList<>(notes);
                notes.add("เรียกเก็บตามการส่งของ รอบส่งที่ " + roundNo);
            }
        } else {
            depositNoticeService.requireTypedWithinRemainder(resolved, typedTotal);
        }
        DepositNoticeService.RemainingInvoiceMoney money = partialMoney != null ? partialMoney
            : depositNoticeService.computeRemainingInvoiceMoney(resolved, typedTotal);

        DepositNoticeService.CustomerHeaderInfo header = snap.header();
        TicketSummaryDto s = snap.ticketSummary();
        String reference = req != null && req.reference() != null ? req.reference() : resolved.defaultReference();
        String depositReference = req != null && req.depositReference() != null
            ? req.depositReference() : resolved.defaultDepositReference();
        LocalDate docDate = req != null && req.docDate() != null ? req.docDate() : LocalDate.now(BANGKOK);

        // This is the same SELECT-then-INSERT shape #revise documents a race for: the two checks
        // above (sameChainLive/anotherDraftLive) can both read "clear" before either of two
        // concurrent createDraft calls commits, and the SECOND insertDraft then trips one of V188's
        // partial unique indexes (ux_remaining_invoice_ticket_draft, per DEAL) as a raw Postgres
        // unique violation. Map it to the same 409 #revise's own race maps to, never an unmapped 500.
        long id;
        try {
            id = stored.insertDraft(ticketId, quotationId, resolved.matchedDepositNoticeId(),
                reference, depositReference, docDate, notes,
                header.customerNameOr(s.customerName()), header.taxId(), header.branch(), header.addressOnly(), header.projectName(),
                itemsTotal, depositAmount, money.netAmount(), money.vatAmount(), money.grandTotal(), typedTotal == null ? null : typedTotal.setScale(2, java.math.RoundingMode.HALF_UP),
                snap.names(), actor.id(), actor.name());
        } catch (DataIntegrityViolationException e) {
            throw new ApiException(HttpStatus.CONFLICT,
                "งานนี้มีร่างใบแจ้งหนี้ส่วนที่เหลืออยู่แล้ว กรุณาออกหรือลบร่างเดิมก่อน");
        }
        stored.setDeliveryRequest(id, roundId);
        // request #153: every new invoice starts on สำนักงานใหญ่, whatever the customer record says
        stored.setPrintedBranch(id, req != null && req.printedBranch() != null ? req.printedBranch()
            : th.co.glr.hr.customer.CustomerPrintRule.HEAD_OFFICE);
        if (partial) stored.setPartial(id, true, null);
        stored.replaceItems(id, items);
        return requireStored(id);
    }

    /** Re-snapshots items/deposit-deduction/customer header from the row's OWN already-chosen source quotation,
     * then applies whichever dialog fields the request actually supplied, carrying every omitted one forward from
     * the existing row. Works on a DRAFT and, in place (same number, same status), on an ISSUED invoice — the latter
     * leaves an EDITED event on the deal; a SUPERSEDED one is refused (409). */
    @Transactional
    public RemainingInvoiceDocumentDto updateDraft(long id, RemainingInvoiceDraftRequest req, UserPrincipal actor) {
        tickets.lockTicketForUpdate(requireStored(id).ticketId()); // round caps read the sibling invoices
        RemainingInvoiceDocumentDto existing = requireEditable(id);
        depositNoticeService.requireDepositNoticeIssueGate(existing.ticketId(), actor);
        depositNoticeService.requirePreparerInDeal(existing.ticketId(), req == null ? null : req.preparerId(), existing.preparerId());

        DepositNoticeService.RemainingInvoiceSnapshot snap = depositNoticeService.resolveRemainingInvoiceSnapshot(
            existing.ticketId(), existing.customerQuotationId(), actor, existing.names(),
            req == null ? IssueNames.Choice.KEEP : req.nameChoice());
        DepositNoticeService.ResolvedRemainingInvoice resolved = snap.resolved();
        if (resolved.blockingReason() != null) {
            throw new ApiException(HttpStatus.CONFLICT, resolved.blockingReason());
        }
        depositNoticeService.requireNamesUnbilled("REMAINING_INVOICE", id, existing.names(), snap.names(),
            "ใบแจ้งหนี้ส่วนที่เหลือ");

        List<RemainingInvoiceItemDto> items = resolved.items();
        BigDecimal depositAmount = nz(resolved.depositAmount());
        List<String> notes = req != null && req.notes() != null ? req.notes() : existing.notes();

        BigDecimal itemsTotal = resolved.itemsTotal();
        // the dialog sends its whole body, so a null typedTotal clears it (computed again); no body keeps the stored one
        BigDecimal typedTotal = req == null ? existing.typedTotal() : req.typedTotal();
        DepositNoticeService.RemainingInvoiceMoney money;
        if (existing.deliveryRequestId() != null && "ISSUED".equals(existing.status())
                && stored.sentRoundNo(existing.ticketId(), existing.deliveryRequestId()).isEmpty()) {
            // the warehouse sent the round back: its issued invoice holds still until the round is sent again
            throw new ApiException(HttpStatus.CONFLICT, "คำขอนี้ถูกส่งกลับ กรุณาส่งคำขออีกครั้งก่อนแก้ใบแจ้งหนี้");
        }
        if (existing.partial()) {
            PartialBuild pb = buildPartial(existing.ticketId(), existing.customerQuotationId(), selfIds(id), resolved,
                req != null && req.lines() != null ? req.lines() : storedPicks(existing), typedTotal);
            items = pb.items(); itemsTotal = pb.itemsTotal(); depositAmount = pb.deposit(); money = pb.money();
        } else {
            money = moneyOfWholeNotice(existing, resolved, typedTotal);
        }

        DepositNoticeService.CustomerHeaderInfo header = snap.header();
        TicketSummaryDto s = snap.ticketSummary();
        if ((existing.deliveryRequestId() != null || existing.partial()) && "ISSUED".equals(existing.status())) {
            requireNotTakingLaterMoney(existing.ticketId(), existing.baseNumber(), existing.grandTotal(), money.grandTotal());
        }
        requireRowUpdated(stored.updateSnapshot(id, resolved.matchedDepositNoticeId(), header.customerNameOr(s.customerName()), header.taxId(),
            header.branch(), header.addressOnly(), header.projectName(),
            itemsTotal, depositAmount, money.netAmount(), money.vatAmount(), money.grandTotal(), existing.status()), id);
        stored.setTypedTotal(id, typedTotal);
        // request #153: a save without the field keeps the stored choice (a never-chosen invoice stays as it printed)
        // and another เรียน is another customer: the branch chosen for the one before goes back to สำนักงานใหญ่
        if (req != null && req.printedBranch() != null) stored.setPrintedBranch(id, req.printedBranch());
        else if (!Objects.equals(existing.names(), snap.names())) {
            stored.setPrintedBranch(id, th.co.glr.hr.customer.CustomerPrintRule.HEAD_OFFICE);
        }
        stored.replaceItems(id, items);

        String reference = req != null && req.reference() != null ? req.reference() : existing.reference();
        String depositReference = req != null && req.depositReference() != null
            ? req.depositReference() : existing.depositReference();
        LocalDate docDate = req != null && req.docDate() != null ? req.docDate() : existing.docDate();
        requireRowUpdated(stored.updateDraftFields(id, reference, depositReference, docDate, notes,
            req == null ? null : req.preparerId(), snap.names(), existing.status()), id);

        RemainingInvoiceDocumentDto updated = requireStored(id);
        if ("ISSUED".equals(existing.status())) {
            tickets.addEvent(existing.ticketId(), actor.id(), actor.name(), TicketEventKind.EDITED, null, null,
                "แก้ไขใบแจ้งหนี้ส่วนที่เหลือ " + existing.docNumber() + " (ออกเลขแล้ว): "
                    + "อ้างอิง \"" + Objects.toString(existing.reference(), "") + "\" → \"" + Objects.toString(updated.reference(), "") + "\""
                    + " · อ้างอิงมัดจำ \"" + Objects.toString(existing.depositReference(), "") + "\" → \"" + Objects.toString(updated.depositReference(), "") + "\""
                    + " · วันที่ " + existing.docDate() + " → " + updated.docDate()
                    + (Objects.equals(existing.customerName(), updated.customerName()) ? ""
                        : " · เรียน \"" + Objects.toString(existing.customerName(), "") + "\" → \"" + Objects.toString(updated.customerName(), "") + "\"")
                    + (Objects.equals(existing.customerBranch(), updated.customerBranch()) ? ""
                        : " · สาขา \"" + Objects.toString(existing.customerBranch(), "") + "\" → \"" + Objects.toString(updated.customerBranch(), "") + "\"")
                    + " · ยอดชำระ " + ThaiText.money(existing.grandTotal()) + " → " + ThaiText.money(updated.grandTotal()));
            if (existing.grandTotal().compareTo(updated.grandTotal()) != 0) {
                // account collects against this total, same channel as issue()
                boolean noVat = updated.vatAmount() != null && updated.vatAmount().signum() == 0;
                notifications.notifyByRoleAtLink("account", TicketEventKind.EDITED,
                    "แก้ไขใบแจ้งหนี้ " + existing.docNumber() + " (ออกเลขแล้ว)\n"
                        + DealNoticeText.dealLabel(s.code(), header.customerNameOr(s.customerName())) + " · ยอดชำระรวม " + (noVat ? "" : "VAT ")
                        + ThaiText.money(existing.grandTotal()) + " → " + ThaiText.money(updated.grandTotal()) + " บาท",
                    "/finance/deals/" + existing.ticketId());
            }
        }
        return updated;
    }

    /** The document chain's own rule (DocumentChainRules#remainingPrerequisiteReason), so the deal page never offers what
     * this refuses and this never allows what the page holds back (Ploy 12-02). */
    private static void requirePrerequisites(TicketSummaryDto s) {
        String reason = DocumentChainRules.remainingPrerequisiteReason(s.depositPolicy(), s.paymentStatus());
        if (DocumentChainRules.ORDER_NOT_CONFIRMED.equals(reason)) {
            throw new ApiException(HttpStatus.CONFLICT, "ยืนยันคำสั่งซื้อก่อน จึงออกใบแจ้งหนี้ส่วนที่เหลือได้");
        }
        if (DocumentChainRules.DEPOSIT_NOT_RECEIVED.equals(reason)) {
            throw new ApiException(HttpStatus.CONFLICT, "ออกใบแจ้งหนี้ส่วนที่เหลือได้หลังฝ่ายบัญชียืนยันรับมัดจำ");
        }
    }

    /** DRAFT → ISSUED: mints (first issue) or carries forward (revision) the {@code base_number},
     * bumps {@code version}, computes {@code doc_number = base_number + "-" + version}, and
     * supersedes the predecessor this issue replaces — same shape {@code
     * ImportRequestService#issue}/{@code DepositNoticeService#issue} already document, except
     * numbering: this document keeps ONE base_number across every revision (only the version
     * suffix moves), where those two mint an entirely new number on every issue.
     *
     * <p>Before freezing, this method RE-SNAPSHOTS items/deduction/customer/money from the latest
     * ISSUED deposit notice (+ this draft's own already-chosen accepted quotation — never
     * re-selects a different chain, same discipline {@link #updateDraft} follows) through the exact
     * same {@code resolveRemainingInvoiceSnapshot} computation createDraft/updateDraft use — a
     * draft that has gone stale since it was created/last edited (the source deposit notice was
     * re-issued at a different amount, say) is never issued with its own outdated numbers. The
     * negative-net/capacity refusals this resolution can produce apply HERE, at issue, exactly as
     * they do at create/update time. Only the dialog fields the caller already typed (reference/
     * depositReference/docDate/notes) are preserved verbatim — those are not recomputed.
     *
     * <p>ONE live remaining invoice per DEAL: issuing supersedes EVERY other currently-ISSUED
     * remaining invoice on this ticket, not merely this chain's own predecessor (which only {@link
     * RemainingInvoiceRepository#lockIssuedPredecessor} — used for NUMBERING, i.e. "is this a
     * revision of the SAME chain" — can see). A sibling chain's own ISSUED row is superseded even
     * though it shares no {@code base_number} with this one; the superseded row is untouched
     * otherwise and stays downloadable. */
    @Transactional
    public RemainingInvoiceDocumentDto issue(long id, UserPrincipal actor) {
        RemainingInvoiceDocumentDto draft = requireDraft(id);
        // Serializes with แก้ยอดรับมัดจำ (TicketService#editDepositAmount), which checks no invoice is issued under this lock.
        tickets.lockTicketForUpdate(draft.ticketId());
        draft = requireDraft(id);
        depositNoticeService.requireDepositNoticeIssueGate(draft.ticketId(), actor);
        TicketSummaryDto s = requireTicketSummary(draft.ticketId());
        depositNoticeService.requireActiveLifecycle(s);
        requirePrerequisites(s);

        // Refresh the snapshot from the current live state before freezing anything.
        DepositNoticeService.RemainingInvoiceSnapshot snap = depositNoticeService.resolveRemainingInvoiceSnapshot(
            draft.ticketId(), draft.customerQuotationId(), actor, draft.names(), IssueNames.Choice.KEEP);
        DepositNoticeService.ResolvedRemainingInvoice resolved = snap.resolved();
        if (resolved.blockingReason() != null) {
            throw new ApiException(HttpStatus.CONFLICT, resolved.blockingReason());
        }
        List<RemainingInvoiceItemDto> items = resolved.items();
        if (items.isEmpty()) {
            throw new ApiException(HttpStatus.CONFLICT, "ใบแจ้งหนี้ส่วนที่เหลือยังไม่มีรายการสินค้า");
        }
        BigDecimal depositAmount = nz(resolved.depositAmount());

        BigDecimal itemsTotal = resolved.itemsTotal();
        PartialBuild partialBuild = draft.partial()
            ? buildPartial(draft.ticketId(), draft.customerQuotationId(), selfIds(id), resolved, storedPicks(draft), draft.typedTotal())
            : null;
        if (partialBuild != null) {
            items = partialBuild.items(); itemsTotal = partialBuild.itemsTotal(); depositAmount = partialBuild.deposit();
        }
        if (draft.deliveryRequestId() != null && !draft.partial() && draft.typedTotal() == null) {
            throw new ApiException(HttpStatus.CONFLICT, "กรอกยอดชำระของคำขอนี้ก่อนออกใบแจ้งหนี้");
        }
        if (draft.deliveryRequestId() == null && !draft.partial() && stored.findByTicket(draft.ticketId()).stream()
                .anyMatch(d -> "ISSUED".equals(d.status()) && isNonPayable(d))) {
            throw new ApiException(HttpStatus.CONFLICT, ROUND_BILLED);
        }
        if (draft.deliveryRequestId() != null && stored.sentRoundNo(draft.ticketId(), draft.deliveryRequestId()).isEmpty()) {
            throw new ApiException(HttpStatus.CONFLICT, "คำขอนี้ถูกส่งกลับ กรุณาส่งคำขออีกครั้งก่อนออกใบแจ้งหนี้");
        }
        DepositNoticeService.RemainingInvoiceMoney money;
        if (partialBuild != null) {
            money = partialBuild.money();
        } else {
            requireTyped(draft, resolved, draft.typedTotal());
            money = depositNoticeService.computeRemainingInvoiceMoney(resolved, draft.typedTotal());
        }
        DepositNoticeService.CustomerHeaderInfo header = snap.header();
        TicketSummaryDto snapSummary = snap.ticketSummary();

        // Freeze the REFRESHED content onto this row before minting — the user-typed dialog fields
        // (reference/depositReference/docDate/notes) are untouched by this call.
        stored.updateSnapshot(id, resolved.matchedDepositNoticeId(), header.customerNameOr(snapSummary.customerName()), header.taxId(),
            header.branch(), header.addressOnly(), header.projectName(),
            itemsTotal, depositAmount, money.netAmount(), money.vatAmount(), money.grandTotal(), "DRAFT");
        stored.replaceItems(id, items);

        LocalDate today = LocalDate.now(BANGKOK);
        int thaiYear = today.getYear() + 543;

        // Number is minted/carried INSIDE this transaction — same "a refused issue rolls the
        // number back, never wastes it" property DepositNoticeRepository#nextDocNumber documents.
        // lockIssuedPredecessor is scoped to THIS chain (same customer_quotation_id) — it answers
        // "is this a revision", not "is there any other live sibling" (that is the separate
        // supersede-everyone-else pass below).
        Optional<RemainingInvoiceRepository.PredecessorNumber> predecessor = draft.partial()
            ? stored.lockIssuedPartialPredecessor(id)
            : stored.lockIssuedPredecessor(draft.ticketId(), draft.customerQuotationId(), draft.deliveryRequestId());
        String baseNumber;
        int version;
        if (predecessor.isPresent()) {
            baseNumber = predecessor.get().baseNumber();
            version = predecessor.get().version() + 1;
        } else {
            baseNumber = stored.nextDocNumber(thaiYear);
            version = 1;
        }
        String docNumber = baseNumber + "-" + version;
        if ((draft.deliveryRequestId() != null || draft.partial()) && predecessor.isPresent()) {
            requireNotTakingLaterMoney(draft.ticketId(), baseNumber, requireStored(predecessor.get().id()).grandTotal(),
                money.grandTotal());
        }

        // Supersede EVERY other currently-ISSUED remaining invoice on this ticket, whatever
        // chain it belongs to — not just this chain's own predecessor. Done BEFORE this row's own
        // compare-and-set (same forced ordering V154's own Javadoc explains at length for the
        // same-chain case: two rows must never both read ISSUED, not even for the instant between
        // two separate writes).
        for (RemainingInvoiceDocumentDto sibling : stored.findByTicket(draft.ticketId())) {
            // another round's invoice stays; a plain one (which defines all that is owed) gives way to round billing
            // a partial notice stands beside the others; only its own predecessor gives way, and a standing plain one
            boolean ownPredecessor = predecessor.isPresent() && draft.partial() && sibling.id() == predecessor.get().id();
            if (sibling.id() != id && "ISSUED".equals(sibling.status()) && (ownPredecessor || (!sibling.partial()
                    && (sibling.deliveryRequestId() == null || sibling.deliveryRequestId().equals(draft.deliveryRequestId()))))) {
                stored.supersede(sibling.id(), id);
            }
        }

        int rows = stored.issue(id, baseNumber, version, docNumber, actor.id(), actor.name());
        if (rows == 0) {
            throw new ApiException(HttpStatus.CONFLICT,
                "ใบแจ้งหนี้ส่วนที่เหลือนี้ถูกออกไปแล้วโดยผู้ใช้อื่น กรุณาโหลดข้อมูลใหม่แล้วลองอีกครั้ง");
        }

        tickets.addEvent(draft.ticketId(), actor.id(), actor.name(), TicketEventKind.DOCUMENT_ISSUED,
            s.status(), s.status(), "ใบแจ้งหนี้ส่วนที่เหลือ " + docNumber + " ออกแล้ว");

        RemainingInvoiceDocumentDto issued = requireStored(id);
        // Account collects the balance against this invoice; an EN invoice has no VAT to mention.
        boolean noVat = issued.vatAmount() != null && issued.vatAmount().signum() == 0;
        notifications.notifyByRoleAtLink("account", TicketEventKind.REMAINING_INVOICE_ISSUED,
            actor.name() + " ออกใบแจ้งหนี้ " + docNumber + (version > 1 ? " (ฉบับแก้ไข)" : "") + " แล้ว\n"
                + DealNoticeText.dealLabel(s.code(), header.customerNameOr(s.customerName())) + " · ยอดชำระรวม "
                + (noVat ? "" : "VAT ") + ThaiText.money(issued.grandTotal()) + " บาท"
                + "\nสิ่งที่ต้องทำต่อ: ตรวจรับเงินโอนจากลูกค้า แล้วบันทึกรับชำระในระบบ",
            "/finance/deals/" + draft.ticketId());
        return issued;
    }

    /** Prepares a correction: a new DRAFT copying the ISSUED document's own body/items VERBATIM
     * (not a live re-snapshot — {@link #updateDraft} is how a corrector then refreshes the content
     * before re-issuing). The form being corrected STAYS ISSUED until the replacement is actually
     * issued — see {@link #issue}.
     *
     * <p>Refuses (409) a live DRAFT for a DIFFERENT quotation chain on this same deal too, not only
     * a same-chain one — the identical cross-chain refusal {@link #createDraft}'s own {@code
     * anotherDraftLive} check applies, enforceable as a real DB invariant because
     * {@code ux_remaining_invoice_ticket_draft} allows one DRAFT per {@code ticket_id}, not per
     * (ticket, quotation). Without it, revise() could insert a second DRAFT belonging to a
     * different chain than any existing one and immediately trip that index as an unmapped
     * constraint violation instead of the clear 409 below. */
    @Transactional
    public RemainingInvoiceDocumentDto revise(long id, UserPrincipal actor) {
        RemainingInvoiceDocumentDto issued = requireIssued(id);
        depositNoticeService.requireDepositNoticeIssueGate(issued.ticketId(), actor);
        TicketSummaryDto s = requireTicketSummary(issued.ticketId());
        depositNoticeService.requireActiveLifecycle(s);

        List<RemainingInvoiceDocumentDto> existingForTicket = stored.findByTicket(issued.ticketId());
        boolean hasLiveDraft = existingForTicket.stream()
            .anyMatch(d -> "DRAFT".equals(d.status()) && Objects.equals(d.customerQuotationId(), issued.customerQuotationId()));
        if (hasLiveDraft) {
            throw new ApiException(HttpStatus.CONFLICT,
                "มีร่างฉบับแก้ไขของใบแจ้งหนี้ส่วนที่เหลือนี้อยู่แล้ว กรุณาออกหรือลบร่างเดิมก่อน");
        }
        // Cross-chain DRAFT refusal, mirroring createDraft's own anotherDraftLive check: ONE live
        // remaining invoice per DEAL, not per chain.
        boolean anotherDraftLive = existingForTicket.stream()
            .anyMatch(d -> "DRAFT".equals(d.status()) && !Objects.equals(d.customerQuotationId(), issued.customerQuotationId()));
        if (anotherDraftLive) {
            throw new ApiException(HttpStatus.CONFLICT,
                "งานนี้มีร่างใบแจ้งหนี้ส่วนที่เหลืออยู่แล้ว (ใบเสนอราคาหรือคำขอส่งของอื่น) กรุณาออกหรือลบร่างเดิมก่อน");
        }

        // The two checks above are a plain SELECT-then-INSERT: two concurrent revise() calls (or a
        // concurrent createDraft) can both read "no live draft" before either commits, and the
        // SECOND insertDraft then trips ux_remaining_invoice_ticket_draft (V188, one DRAFT per
        // ticket) as a raw Postgres unique-violation. ApiExceptionHandler has no generic mapping for
        // that, so it would surface as an opaque 500 instead of the 409 this race deserves -- the
        // loser simply lost a race for a slot the winner legitimately holds.
        long draftId;
        try {
            draftId = stored.insertDraft(issued.ticketId(), issued.customerQuotationId(), issued.depositNoticeId(),
                issued.reference(), issued.depositReference(), issued.docDate(), issued.notes(),
                issued.customerName(), issued.customerTaxId(), issued.customerBranch(), issued.customerAddress(),
                issued.projectName(), issued.itemsTotal(), issued.depositDeduction(), issued.netAmount(),
                issued.vatAmount(), issued.grandTotal(), issued.typedTotal(), issued.names(), actor.id(), actor.name());
            if (issued.preparerId() != null) stored.copyPreparer(draftId, issued.preparerId(), issued.preparerName());
            stored.setPrintedBranch(draftId, issued.printedBranch()); // a revision prints the branch its original does
            stored.setDeliveryRequest(draftId, issued.deliveryRequestId());
            if (issued.partial()) stored.setPartial(draftId, true, issued.id());
        } catch (DataIntegrityViolationException e) {
            throw new ApiException(HttpStatus.CONFLICT,
                "มีร่างฉบับแก้ไขของใบแจ้งหนี้ส่วนที่เหลือนี้อยู่แล้ว กรุณาออกหรือลบร่างเดิมก่อน");
        }
        stored.replaceItems(draftId, issued.items().stream()
            .map(it -> new RemainingInvoiceItemDto(it.seq(), it.description(), it.qty(), it.unit(),
                it.unitPrice(), it.discountLabel(), it.netUnitPrice(), it.amount(), it.sourceSeq()))
            .toList());
        return requireStored(draftId);
    }

    /** A draft that should not exist is deleted, not tombstoned — it has no number and no audit weight, matching
     * ImportRequestService#deleteDraft's own reasoning. */
    @Transactional
    public void deleteDraft(long id, UserPrincipal actor) {
        RemainingInvoiceDocumentDto existing = requireDraft(id);
        depositNoticeService.requireDepositNoticeIssueGate(existing.ticketId(), actor);
        if (stored.deleteDraft(id) == 0) {
            throw new ApiException(HttpStatus.CONFLICT, "ลบได้เฉพาะใบแจ้งหนี้ส่วนที่เหลือที่ยังไม่ออกเลข (DRAFT)");
        }
    }

    // ── helpers ──────────────────────────────────────────────────────────────────────────────

    /** The STORED snapshot as the renderer prints it. The preparer is the invoice's chosen preparer (default: the deal's owner). */
    private RemainingInvoiceRenderModel toRenderable(RemainingInvoiceDocumentDto doc) {
        List<RemainingInvoiceItemDto> items = (doc.items() != null ? doc.items() : List.<RemainingInvoiceDocumentItemDto>of())
            .stream()
            .map(it -> new RemainingInvoiceItemDto(it.seq(), it.description(), it.qty(), it.unit(),
                it.unitPrice(), it.discountLabel(), it.netUnitPrice(), it.amount()))
            .toList();
        // a DRAFT file never carries a real signature
        var sig = "DRAFT".equals(doc.status()) ? java.util.Optional.<th.co.glr.hr.dealquotation.EmployeeSignatureRepository.SignatureImage>empty()
            : depositNoticeService.preparerSignature(doc.preparerId());
        return new RemainingInvoiceRenderModel(
            doc.docDate(), doc.docNumber() != null ? doc.docNumber() : "(ร่าง)",
            doc.customerName(), doc.customerBranch(), doc.customerTaxId(), doc.customerAddress(), doc.projectName(),
            doc.reference(), doc.depositReference(), items,
            nz(doc.depositDeduction()), doc.netAmount(), doc.vatAmount(), doc.grandTotal(),
            doc.preparerName() != null ? doc.preparerName() : doc.createdByName(),
            sig.map(x -> x.image()).orElse(null),
            // feedback #88: a typed total prints a ปรับยอด line so items - deposit + adjustment = net
            doc.partial() ? partialAdjustment(doc, items)
                : doc.typedTotal() == null || doc.itemsTotal() == null ? null
                    : doc.netAmount().subtract(doc.itemsTotal().subtract(nz(doc.depositDeduction()))),
            doc.partial() ? "ปรับยอด" : doc.deliveryRequestId() == null ? null : "หัก  ส่วนที่ไม่ได้เรียกเก็บในรอบส่งนี้",
            doc.partial() ? partialNo(doc) : null);
    }

    /** The round/plain checks and money of a whole-remainder (not partial) notice being edited. */
    private DepositNoticeService.RemainingInvoiceMoney moneyOfWholeNotice(RemainingInvoiceDocumentDto existing,
            DepositNoticeService.ResolvedRemainingInvoice resolved, BigDecimal typedTotal) {
        if (existing.deliveryRequestId() != null && "ISSUED".equals(existing.status()) && typedTotal == null) {
            // blank would bill the whole remainder, past the other rounds' invoices
            throw new ApiException(HttpStatus.BAD_REQUEST, "กรุณาระบุยอดชำระของใบแจ้งหนี้คำขอส่งของ");
        }
        requireTyped(existing, resolved, typedTotal);
        return depositNoticeService.computeRemainingInvoiceMoney(resolved, typedTotal);
    }

    // ── partial notice (spec 0029) ──────────────────────────────────────────────────────────

    /** A round invoice or a partial notice: many may stand at once, and none changes what is owed. */
    private static boolean isNonPayable(RemainingInvoiceDocumentDto d) {
        return d.partial() || d.deliveryRequestId() != null;
    }

    private record PartialBuild(List<RemainingInvoiceItemDto> items, BigDecimal itemsTotal, BigDecimal deposit,
                                DepositNoticeService.RemainingInvoiceMoney money) {}

    private java.util.Set<Long> selfIds(long id) {
        return stored.selfIds(id);
    }

    private static List<RemainingInvoiceDraftRequest.PartialPick> storedPicks(RemainingInvoiceDocumentDto doc) {
        return doc.items().stream().filter(it -> it.sourceSeq() != null)
            .map(it -> new RemainingInvoiceDraftRequest.PartialPick(it.sourceSeq(), it.qty(), it.description())).toList();
    }

    /** Picked lines and quantities to stored items and money. Goods lines are the resolved items with qty above 0. */
    private PartialBuild buildPartial(long ticketId, Long quotationId, java.util.Set<Long> self,
            DepositNoticeService.ResolvedRemainingInvoice resolved, List<RemainingInvoiceDraftRequest.PartialPick> lines,
            BigDecimal typedTotal) {
        List<RemainingInvoiceItemDto> goods = resolved.items().stream()
            .filter(i -> i.qty() != null && i.qty().signum() > 0).toList();
        java.util.Map<Integer, BigDecimal> pick = new java.util.HashMap<>();
        for (RemainingInvoiceDraftRequest.PartialPick l : lines == null ? List.<RemainingInvoiceDraftRequest.PartialPick>of() : lines) {
            if (l.qty() == null || l.qty().signum() < 0 || l.qty().stripTrailingZeros().scale() > 2) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "จำนวนต้องไม่ติดลบ และมีทศนิยมไม่เกิน 2 ตำแหน่ง");
            }
            RemainingInvoiceItemDto line = goods.stream().filter(g -> g.seq() == l.seq()).findFirst().orElse(null);
            if (line == null) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "ไม่พบรายการที่เลือกในใบเสนอราคา");
            }
            // a pick is keyed by the resolved seq: the same seq with other text means the quotation changed since it was picked
            if (l.description() != null && !l.description().equals(line.description())) {
                throw new ApiException(HttpStatus.CONFLICT, "รายการในใบเสนอราคาเปลี่ยนไป กรุณาเลือกรายการใหม่");
            }
            if (pick.put(l.seq(), l.qty()) != null) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "เลือกรายการเดิมซ้ำ");
            }
        }
        if (pick.values().stream().noneMatch(q -> q.signum() > 0)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "กรุณาเลือกรายการที่ต้องการเรียกเก็บอย่างน้อย 1 รายการ");
        }
        java.util.Map<Integer, BigDecimal> billed = stored.billedBySeq(ticketId, quotationId, self);
        List<RemainingInvoiceItemDto> out = new java.util.ArrayList<>();
        BigDecimal sumGoods = BigDecimal.ZERO, picked = BigDecimal.ZERO;
        boolean takesAll = true;
        for (RemainingInvoiceItemDto g : goods) {
            BigDecimal p = pick.getOrDefault(g.seq(), BigDecimal.ZERO);
            BigDecimal left = g.qty().subtract(billed.getOrDefault(g.seq(), BigDecimal.ZERO)).max(BigDecimal.ZERO);
            if (p.compareTo(left) > 0) {
                throw new ApiException(HttpStatus.CONFLICT, "รายการ \"" + g.description() + "\" เรียกเก็บได้อีกไม่เกิน "
                    + left.stripTrailingZeros().toPlainString() + (g.unit() == null ? "" : " " + g.unit())
                    + " (ส่วนที่เหลือถูกเรียกเก็บในใบแจ้งหนี้บางส่วนอื่นแล้ว)");
            }
            if (p.compareTo(left) != 0) takesAll = false;
            sumGoods = sumGoods.add(nz(g.amount()));
            if (p.signum() == 0) continue;
            BigDecimal ratio = p.divide(g.qty(), 10, java.math.RoundingMode.HALF_UP);
            picked = picked.add(nz(g.amount()).multiply(ratio));
            BigDecimal net = g.netUnitPrice() != null ? g.netUnitPrice() : g.unitPrice();
            BigDecimal amount = net != null ? net.multiply(p).setScale(2, java.math.RoundingMode.HALF_UP)
                : nz(g.amount()).multiply(ratio).setScale(2, java.math.RoundingMode.HALF_UP);
            out.add(new RemainingInvoiceItemDto(out.size() + 1, g.description(), p, g.unit(), g.unitPrice(),
                g.discountLabel(), g.netUnitPrice(), amount, g.seq()));
        }
        if (sumGoods.signum() <= 0) {
            throw new ApiException(HttpStatus.CONFLICT, "ใบเสนอราคานี้ไม่มีรายการสินค้าให้เรียกเก็บ");
        }
        BigDecimal share = picked.divide(sumGoods, 10, java.math.RoundingMode.HALF_UP);
        BigDecimal itemsTotal = resolved.itemsTotal().multiply(share).setScale(2, java.math.RoundingMode.HALF_UP);
        BigDecimal deposit = nz(resolved.depositAmount()).multiply(share).setScale(2, java.math.RoundingMode.HALF_UP);
        BigDecimal rate = resolved.vatRate();
        BigDecimal othersBilled = stored.findByTicket(ticketId).stream()
            .filter(d -> "ISSUED".equals(d.status()) && isNonPayable(d) && !self.contains(d.id()))
            .map(d -> nz(d.grandTotal())).reduce(BigDecimal.ZERO, BigDecimal::add);
        BigDecimal cap = depositNoticeService.computeRemainingInvoiceMoney(resolved).grandTotal().subtract(othersBilled);
        DepositNoticeService.RemainingInvoiceMoney money;
        if (typedTotal != null) {
            requireWithin(cap, typedTotal);
            money = depositNoticeService.computeRemainingInvoiceMoney(resolved, typedTotal);
        } else if (takesAll) {
            // the last notice takes the exact remainder, so rounding never leaves 0.01 open
            money = depositNoticeService.computeRemainingInvoiceMoney(resolved, cap.max(BigDecimal.ZERO));
        } else {
            money = rate == null ? depositNoticeService.computeRemainingInvoiceMoney(itemsTotal, deposit)
                : depositNoticeService.computeRemainingInvoiceMoney(itemsTotal, deposit, rate);
            if (money.grandTotal().signum() < 0) {
                throw new ApiException(HttpStatus.CONFLICT, "ยอดหลังหักมัดจำติดลบ กรุณาเพิ่มรายการที่เรียกเก็บ");
            }
            requireWithin(cap, money.grandTotal());
        }
        return new PartialBuild(out, itemsTotal, deposit, money);
    }

    /** n of "ใบแจ้งหนี้บางส่วน ครั้งที่ n": this notice's place among the deal's partial notices by their first number; a new one takes the next. */
    private int partialNo(RemainingInvoiceDocumentDto doc) {
        String base = doc.baseNumber() != null ? doc.baseNumber()
            : stored.revisesId(doc.id()).flatMap(r -> stored.findById(r)).map(RemainingInvoiceDocumentDto::baseNumber).orElse(null);
        List<String> bases = stored.findByTicket(doc.ticketId()).stream()
            .filter(d -> d.partial() && d.baseNumber() != null).map(RemainingInvoiceDocumentDto::baseNumber)
            .distinct().sorted().toList();
        return base == null ? bases.size() + 1 : bases.indexOf(base) + 1;
    }

    /** Lines less deposit never quite meet a partial notice's net (document discount spread, rounding, a typed total, the last notice): the sheet shows the gap as one line. */
    private BigDecimal partialAdjustment(RemainingInvoiceDocumentDto doc, List<RemainingInvoiceItemDto> items) {
        BigDecimal lines = items.stream().map(i -> nz(i.amount())).reduce(BigDecimal.ZERO, BigDecimal::add);
        BigDecimal gap = nz(doc.netAmount()).subtract(lines.subtract(nz(doc.depositDeduction())));
        return gap.signum() == 0 ? null : gap;
    }

    private static final String ROUND_BILLED =
        "งานนี้มีใบแจ้งหนี้บางส่วนหรือเรียกเก็บตามคำขอส่งของแล้ว จึงออกใบแจ้งหนี้ทั้งจำนวนไม่ได้ กรุณาเปิดใบแจ้งหนี้ส่วนที่เหลือแล้วเปิด \"เรียกเก็บบางรายการ\" เพื่อเรียกเก็บส่วนที่เหลือ";

    /** The most a round's invoice may be: the computed remainder less what the other rounds' invoices already ask. */
    private BigDecimal roundCap(long ticketId, long roundId, DepositNoticeService.ResolvedRemainingInvoice resolved) {
        BigDecimal others = stored.findByTicket(ticketId).stream()
            .filter(d -> "ISSUED".equals(d.status()) && d.deliveryRequestId() != null && d.deliveryRequestId() != roundId)
            .map(d -> nz(d.grandTotal())).reduce(BigDecimal.ZERO, BigDecimal::add);
        return depositNoticeService.computeRemainingInvoiceMoney(resolved).grandTotal().subtract(others);
    }

    private void requireNotTakingLaterMoney(long ticketId, String baseNumber, BigDecimal before, BigDecimal after) {
        if (after.compareTo(before) > 0 && stored.laterRoundHoldsMoney(ticketId, baseNumber, before)) {
            throw new ApiException(HttpStatus.CONFLICT,
                "เงินที่รับแล้วถูกนับให้ใบแจ้งหนี้คำขอถัดไป จึงเพิ่มยอดใบนี้ไม่ได้ กรุณาเรียกเก็บส่วนเพิ่มในคำขอถัดไป");
        }
    }

    private static void requireWithin(BigDecimal cap, BigDecimal typed) {
        BigDecimal rounded = typed == null ? null : typed.setScale(2, java.math.RoundingMode.HALF_UP);
        if (rounded != null && (rounded.signum() <= 0 || rounded.compareTo(cap) > 0)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ยอดชำระต้องมากกว่า 0 และไม่เกินยอดคงเหลือ (฿"
                + String.format(java.util.Locale.US, "%,.2f", cap) + ")");
        }
    }

    private void requireTyped(RemainingInvoiceDocumentDto doc, DepositNoticeService.ResolvedRemainingInvoice resolved,
                              BigDecimal typed) {
        if (doc.deliveryRequestId() == null) {
            depositNoticeService.requireTypedWithinRemainder(resolved, typed);
        } else {
            requireWithin(roundCap(doc.ticketId(), doc.deliveryRequestId(), resolved), typed);
        }
    }

    private List<String> defaultNotes() {
        return depositNoticeService.getNoteTemplates().stream()
            .filter(DocumentNoteTemplateDto::defaultSelected)
            .map(DocumentNoteTemplateDto::text)
            .toList();
    }

    private BigDecimal nz(BigDecimal v) {
        return v != null ? v : BigDecimal.ZERO;
    }

    private TicketSummaryDto requireTicketSummary(long ticketId) {
        return tickets.findById(ticketId)
            .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "ไม่พบงานนี้"))
            .summary();
    }

    private RemainingInvoiceDocumentDto requireStored(long id) {
        return stored.findById(id)
            .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "ไม่พบใบแจ้งหนี้ส่วนที่เหลือนี้"));
    }

    private RemainingInvoiceDocumentDto requireEditable(long id) {
        RemainingInvoiceDocumentDto doc = requireStored(id);
        if (!"DRAFT".equals(doc.status()) && !"ISSUED".equals(doc.status())) {
            throw new ApiException(HttpStatus.CONFLICT, DepositNoticeRepository.SUPERSEDED);
        }
        return doc;
    }

    /** A guarded repository write that matched no row: the invoice left the status this request read (issued or
     * superseded meanwhile). 409 and the surrounding transaction rolls the request back. */
    private void requireRowUpdated(int rows, long id) {
        if (rows == 0) {
            throw new ApiException(HttpStatus.CONFLICT, "SUPERSEDED".equals(requireStored(id).status())
                ? DepositNoticeRepository.SUPERSEDED : "ใบแจ้งหนี้ส่วนที่เหลือนี้ถูกเปลี่ยนสถานะแล้ว กรุณาโหลดข้อมูลใหม่แล้วลองอีกครั้ง");
        }
    }

    private RemainingInvoiceDocumentDto requireDraft(long id) {
        RemainingInvoiceDocumentDto doc = requireStored(id);
        if (!"DRAFT".equals(doc.status())) {
            throw new ApiException(HttpStatus.CONFLICT, "ใบแจ้งหนี้ส่วนที่เหลือนี้ไม่ได้อยู่ในสถานะร่าง (DRAFT)");
        }
        return doc;
    }

    private RemainingInvoiceDocumentDto requireIssued(long id) {
        RemainingInvoiceDocumentDto doc = requireStored(id);
        if (!"ISSUED".equals(doc.status())) {
            throw new ApiException(HttpStatus.CONFLICT, "ออกฉบับแก้ไขได้เฉพาะใบแจ้งหนี้ส่วนที่เหลือที่ออกเลขแล้ว");
        }
        return doc;
    }
}
