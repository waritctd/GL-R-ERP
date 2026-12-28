package th.co.glr.hr.deliveryrequest;

import java.math.BigDecimal;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;
import th.co.glr.hr.attachment.AttachmentRepository;
import th.co.glr.hr.attachment.FileStorageService;
import th.co.glr.hr.audit.AuditService;
import th.co.glr.hr.auth.DealEntryAccess;
import th.co.glr.hr.auth.EmployeeAuthRepository;
import th.co.glr.hr.auth.OversightReader;
import th.co.glr.hr.auth.TaxInvoiceIssuer;
import th.co.glr.hr.auth.UserPrincipal;
import th.co.glr.hr.auth.WarehouseStaff;
import th.co.glr.hr.common.ApiException;
import th.co.glr.hr.common.PageRequest;
import th.co.glr.hr.deliveryrequest.DeliveryRequestDtos.ApprovedQuotationDto;
import th.co.glr.hr.deliveryrequest.DeliveryRequestDtos.ConfirmInvoiceRequest;
import th.co.glr.hr.deliveryrequest.DeliveryRequestDtos.InvoiceDto;
import th.co.glr.hr.deliveryrequest.DeliveryRequestDtos.InvoiceNameChoice;
import th.co.glr.hr.deliveryrequest.DeliveryRequestDtos.InvoiceRead;
import th.co.glr.hr.deliveryrequest.DeliveryRequestDtos.LineDto;
import th.co.glr.hr.deliveryrequest.DeliveryRequestDtos.OrderRef;
import th.co.glr.hr.deliveryrequest.DeliveryRequestDtos.RoundDto;
import th.co.glr.hr.deliveryrequest.DeliveryRequestDtos.RoundsResponse;
import th.co.glr.hr.deliveryrequest.DeliveryRequestDtos.SystemDocRef;
import th.co.glr.hr.deliveryrequest.DeliveryRequestDtos.TaxInvoiceUpload;
import th.co.glr.hr.deliveryrequest.DeliveryRequestDtos.UpdateRequest;
import th.co.glr.hr.deliveryrequest.DeliveryRequestDtos.ViewerDto;
import th.co.glr.hr.dealquotation.DealQuotationService;
import th.co.glr.hr.deposit.DepositNoticeService;
import th.co.glr.hr.deposit.RemainingInvoiceService;
import th.co.glr.hr.importrequest.ImportRequestService;
import th.co.glr.hr.paymentslip.PaymentSlipService;
import th.co.glr.hr.notification.NotificationRepository;
import th.co.glr.hr.ticket.AttachType;
import th.co.glr.hr.ticket.DealLifecycle;
import th.co.glr.hr.ticket.DealStage;
import th.co.glr.hr.ticket.FulfilmentStatus;
import th.co.glr.hr.ticket.TicketEventKind;
import th.co.glr.hr.ticket.RoundDeliveryRequest;
import th.co.glr.hr.ticket.TicketRepository;
import java.time.Instant;
import java.time.LocalDate;
import th.co.glr.hr.ticket.TicketService;
import th.co.glr.hr.ticket.TicketSummaryDto;

/**
 * Delivery rounds of one order (V236): sales drafts a request, attaches files and sends it to the warehouse. Read is the
 * deal-read rule ({@link TicketService#requireDealReadAccess}); sales writes are {@link TicketService#canWriteDeliveryRounds}
 * (owner, keyer, grant holder or CEO), else 403 before any 409. The warehouse, invoice and delivery steps are later slices.
 */
@Service
public class DeliveryRequestService {
    private static final String NOT_THIS_DEAL = "เอกสารนี้ไม่ใช่ของงานนี้";
    private static final String FORBIDDEN = "ไม่มีสิทธิ์เข้าถึงรายการนี้";
    /** The Thai labels the deal history shows for the two statuses a void steps back to. */
    private static final Map<String, String> PAYMENT_LABEL = Map.of("CUSTOMER_CONFIRMED", "ลูกค้ายืนยันคำสั่งซื้อ",
        "DEPOSIT_NOTICE_ISSUED", "ออกใบแจ้งมัดจำ");
    private static final BigDecimal INVOICE_ROUNDING_TOLERANCE = BigDecimal.ONE;
    private static final Set<String> OPEN = Set.of(DeliveryRequestDtos.DRAFT, DeliveryRequestDtos.SENT,
        DeliveryRequestDtos.RETURNED, DeliveryRequestDtos.FORWARDED);
    private static final Set<String> EDITABLE = Set.of(DeliveryRequestDtos.DRAFT, DeliveryRequestDtos.RETURNED);

    /** Server-side upload allow-list for round files: PDF, images, Excel. Size is FileStorageService's app.uploads-max-bytes. */
    static final Map<String, String> MIME_BY_EXT = Map.ofEntries(
        Map.entry("pdf", "application/pdf"), Map.entry("jpg", "image/jpeg"), Map.entry("jpeg", "image/jpeg"),
        Map.entry("png", "image/png"), Map.entry("gif", "image/gif"), Map.entry("webp", "image/webp"),
        Map.entry("heic", "image/heic"), Map.entry("heif", "image/heif"), Map.entry("xls", "application/vnd.ms-excel"),
        Map.entry("xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"));
    public static final Set<String> ALLOWED_MIME = Set.copyOf(MIME_BY_EXT.values());
    /** Files one round may hold. */
    static final int MAX_FILES_PER_ROUND = 30;
    private static final String TYPES_MESSAGE = "รองรับเฉพาะไฟล์ PDF, รูปภาพ (JPG, PNG, GIF, WEBP, HEIC) หรือ Excel (XLS, XLSX)";

    private final DeliveryRequestRepository rounds;
    private final TicketRepository tickets;
    private final TicketService ticketService;
    private final PrePortal prePortal;
    private final NotificationRepository notifications;
    private final AttachmentRepository attachments;
    private final FileStorageService fileStorage;
    private final EmployeeAuthRepository employees;
    private final DealQuotationService quotations;
    private final DepositNoticeService depositNotices;
    private final RemainingInvoiceService remainingInvoices;
    private final ImportRequestService importRequests;
    private final PaymentSlipService paymentSlips;
    private final AuditService audit;

    public DeliveryRequestService(DeliveryRequestRepository rounds, TicketRepository tickets, TicketService ticketService,
                                  NotificationRepository notifications, AttachmentRepository attachments,
                                  FileStorageService fileStorage, EmployeeAuthRepository employees,
                                  DealQuotationService quotations, DepositNoticeService depositNotices,
                                  RemainingInvoiceService remainingInvoices, ImportRequestService importRequests,
                                  PrePortal prePortal,
                                  PaymentSlipService paymentSlips,
                                  AuditService audit) {
        this.paymentSlips = paymentSlips;
        this.audit = audit;
        this.rounds = rounds;
        this.tickets = tickets;
        this.ticketService = ticketService;
        this.notifications = notifications;
        this.attachments = attachments;
        this.fileStorage = fileStorage;
        this.employees = employees;
        this.quotations = quotations;
        this.depositNotices = depositNotices;
        this.remainingInvoices = remainingInvoices;
        this.importRequests = importRequests;
        this.prePortal = prePortal;
    }

    private OrderAutoConfirm orderAutoConfirm;

    /** Setter-injected so hand-wired tests are unaffected. */
    @org.springframework.beans.factory.annotation.Autowired(required = false)
    void wireOrderAutoConfirm(OrderAutoConfirm orderAutoConfirm) {
        this.orderAutoConfirm = orderAutoConfirm;
    }

    private th.co.glr.hr.customerquotation.CustomerQuotationService customerQuotations;
    private RoundValueRepository values;
    private TripStops tripStops;

    /** Who tells a trip's driver that a stop left the trip (the trip service; a provider because it needs this service too). */
    public interface TripStops {
        /** {@code roundId} left the open trips {@code tripIds} (a pickup or a cancel); the trips are locked and still to settle. */
        void stopLeft(long roundId, List<Long> tripIds, String why, UserPrincipal actor);
    }

    /** The trip service registers itself when it is built (it needs this service, so this one cannot take it in its constructor). */
    public void wireTripStops(TripStops tripStops) {
        this.tripStops = tripStops;
    }

    /** Closes an open trip with no PLANNED stop left (DONE if anything was delivered on it, CANCELLED if empty; one holding only
     * delayed stops stays open). The caller holds the trip's lock. */
    public void settleTrip(long tripId) {
        rounds.settleTrip(tripId);
    }

    /** A round left its open trips: the trip service tells the driver and closes an emptied trip; without it the trips just settle. */
    private void stopLeft(long rid, List<Long> tripIds, String why, UserPrincipal actor) {
        if (tripIds.isEmpty()) {
            return;
        }
        if (tripStops != null) {
            tripStops.stopLeft(rid, tripIds, why, actor);
        } else {
            tripIds.forEach(rounds::settleTrip);
        }
    }

    /** Setter-injected for the same reason; without it a round shows no expected amount. */
    @org.springframework.beans.factory.annotation.Autowired(required = false)
    void wireRoundValues(RoundValueRepository values) {
        this.values = values;
    }

    private ShipStatusCatalog shipStatuses;

    /** Setter-injected like {@link #wireCustomerQuotations}: the status list (request #141). Null in a hand-wired test, which then
     * has only the eight built-in statuses. */
    @org.springframework.beans.factory.annotation.Autowired(required = false)
    void wireShipStatuses(ShipStatusCatalog shipStatuses) {
        this.shipStatuses = shipStatuses;
    }

    /** The label printed for a status code: the catalog's (hers included), else the built-in one. */
    private String shipLabel(String code) {
        if (shipStatuses != null) {
            return shipStatuses.label(code);
        }
        return SHIP_LABEL.getOrDefault(code, code);
    }

    /** Setter-injected so the hand-wired test call sites keep compiling (the PDF of an older pricing-request quotation). */
    @org.springframework.beans.factory.annotation.Autowired(required = false)
    void wireCustomerQuotations(th.co.glr.hr.customerquotation.CustomerQuotationService customerQuotations) {
        this.customerQuotations = customerQuotations;
    }

    public RoundsResponse list(long ticketId, UserPrincipal actor) {
        RoundsResponse r = listFor(ticketId, actor);
        // Import stays price-free: no round file (they carry prices, the tax invoice included) and no invoice money.
        return "import".equals(actor.role()) ? priceFree(r) : r;
    }

    private RoundsResponse listFor(long ticketId, UserPrincipal actor) {
        if (WarehouseStaff.is(actor)) {
            return listForWarehouse(ticketId, holdsGrant(actor), WarehouseStaff.isPlanner(actor, employees));
        }
        boolean holder = holdsGrant(actor);
        // Account reads the finance view of a deal, never the ticket routes: inside its list scope it may READ the rounds
        // sales has sent (a draft is sales-private), and acts on none of them (only the issuer grant adds actions).
        if ("account".equals(actor.role())) {
            if (tickets.isInAccountScope(ticketId)) {
                return listForAccount(ticketId, actor, holder);
            }
            if (holder && rounds.hasForwardedRound(ticketId)) {
                return listForIssuer(ticketId);
            }
            throw new ApiException(HttpStatus.FORBIDDEN, FORBIDDEN);
        }
        try {
            ticketService.requireDealReadAccess(ticketId, actor);
        } catch (ApiException refused) {
            // The invoice issuer is a person, not a role: refused the deal, it still reads the rounds forwarded to it.
            if (refused.getStatus() == HttpStatus.FORBIDDEN && holder && rounds.hasForwardedRound(ticketId)) {
                return listForIssuer(ticketId);
            }
            throw refused;
        }
        TicketSummaryDto s = summary(ticketId);
        boolean canWrite = ticketService.canWriteDeliveryRounds(s, actor);
        List<ApprovedQuotationDto> approved = withPreDepositMax(s, rounds.approvedQuotations(ticketId));
        VoidCtx vctx = voidCtx(ticketId, holder);
        Memo memo = new Memo();
        memo.codeCreator = employees.canManageAllSalesDocuments(actor);
        List<RoundDto> dtos = rounds.findByTicket(ticketId).stream().map(r -> toDto(r, s, canWrite, false, holder, vctx, memo)).toList();
        if (ticketService.readsOnlyByGrant(s, actor)) {
            // The read-all grant reads rounds sales has sent, never sales' private drafts (and their files), nor
            // that one is open: open/canStart are worked out after this filter.
            dtos = dtos.stream().filter(r -> !DeliveryRequestDtos.DRAFT.equals(r.status())).toList();
        }
        boolean open = dtos.stream().anyMatch(r -> OPEN.contains(r.status()));
        String blocked = open ? null : startBlockedReason(s, canWrite, approved);
        return new RoundsResponse(orderRef(s), dtos, approved, !open && blocked == null, blocked, invoiceable(ticketId));
    }

    private RoundsResponse listForAccount(long ticketId, UserPrincipal actor, boolean holder) {
        TicketSummaryDto s = summary(ticketId);
        VoidCtx vctx = voidCtx(ticketId, true);
        Memo memo = new Memo();
        List<RoundDto> dtos = rounds.findByTicket(ticketId).stream()
            .filter(r -> !DeliveryRequestDtos.DRAFT.equals(r.status()))
            .map(r -> toDto(r, s, false, false, holder, vctx, memo)).toList();
        return new RoundsResponse(orderRef(s), dtos, List.of(), false, "ฝ่ายขายเจ้าของงานเป็นผู้ขอออกใบกำกับ", invoiceable(ticketId));
    }

    /** While a send asks for the pre-portal deposit, each quotation carries the most that deposit may be: its total (VAT
     * included, as the confirm's payable) less the money already on the deal. */
    private List<ApprovedQuotationDto> withPreDepositMax(TicketSummaryDto s, List<ApprovedQuotationDto> approved) {
        if (!asksPreDeposit(s)) {
            return approved;
        }
        BigDecimal paid = tickets.sumPaid(s.id());
        return approved.stream().map(q -> new ApprovedQuotationDto(q.id(), q.number(), q.total(), q.docStatus(),
            q.depositBlockedReason(), q.total().subtract(paid).max(BigDecimal.ZERO), q.legacy())).toList();
    }

    /** What the order may still be invoiced for: its value on its documents minus the confirmed invoices, never below zero. */
    private BigDecimal invoiceable(long ticketId) {
        // Before credit notes (spec 0010): a credit on goods already invoiced must not shrink the next round again.
        return tickets.orderValueBeforeCredits(ticketId).subtract(rounds.invoicedTotal(ticketId)).max(BigDecimal.ZERO);
    }

    private static RoundsResponse priceFree(RoundsResponse r) {
        List<RoundDto> dtos = r.rounds().stream().map(d -> new RoundDto(d.id(), d.roundNo(), d.status(), d.quotationId(),
            d.quotationNumber(), d.note(), d.returnReasonCodes(), d.returnReasonText(), d.requestedByName(), d.sentAt(),
            d.forwardedByName(), d.forwardedAt(), priceFree(d.invoice()), d.lines(), List.of(), d.untickedDocs(), d.viewer(),
            d.customerName(), d.taxId(), d.branch(), d.customerFromDeal(), d.trip(), d.requestedDate(), d.customerPickup(), d.collected(),
            d.invoiceIssuance(), d.laterQty(), null, d.invoiceCustomerId(), d.invoiceCustomerSource(), d.customerAddress(),
            d.invoiceNameChoices(), d.deliveryAddressSource(), d.deliveryAddress(), d.deliveryMapUrl(), d.deliveryContacts(),
            d.deliveryContactChoices(), d.plannedShipDate(), d.shipStatus(), d.shipRemark(),
            d.canSetShipStatus(), d.canCancelShip(), d.correctionCount(), d.customerCode(), d.customerCodeName(),
            d.customerCodeSetByName(), d.customerCodeSetAt(), d.canEditCustomerCode(), d.canCreateCustomerCode(), d.invoicedOutside(), d.warehouseCheckedAt())).toList();
        return new RoundsResponse(r.order(), dtos, r.approvedQuotations(), r.canStart(), r.startBlockedReason(), null);
    }

    private static InvoiceDto priceFree(InvoiceDto i) {
        return i == null ? null : new InvoiceDto(i.number(), i.date(), null, null, null, null, i.invoicedByName(), i.invoicedAt(), null, false);
    }

    /** The invoice issuer works through the round endpoints only: the forwarded (and invoiced) rounds of an order, no
     * quotation money, nothing of a round that is still with sales or the warehouse. */
    private RoundsResponse listForIssuer(long ticketId) {
        TicketSummaryDto s = summary(ticketId);
        VoidCtx vctx = voidCtx(ticketId, true);
        Memo memo = new Memo();
        List<RoundDto> dtos = rounds.findByTicket(ticketId).stream()
            .filter(r -> Set.of(DeliveryRequestDtos.FORWARDED, DeliveryRequestDtos.INVOICED).contains(r.status()))
            .map(r -> toDto(r, s, false, false, true, vctx, memo)).toList();
        return new RoundsResponse(orderRef(s), dtos, List.of(), false, "ฝ่ายขายเจ้าของงานเป็นผู้ขอออกใบกำกับ", invoiceable(ticketId));
    }

    /** The warehouse works through the round endpoints only (never the deal): once sales has sent a request it sees that
     * order's sent rounds, with no quotation money (the order block is names and codes, the quotation list is empty). */
    private RoundsResponse listForWarehouse(long ticketId, boolean issuerFlag, boolean planner) {
        if (!rounds.hasSentRound(ticketId)) {
            throw new ApiException(HttpStatus.FORBIDDEN, FORBIDDEN);
        }
        TicketSummaryDto s = summary(ticketId);
        VoidCtx vctx = voidCtx(ticketId, issuerFlag);
        Memo memo = new Memo();
        memo.planner = planner;
        List<RoundDto> dtos = rounds.findByTicket(ticketId).stream()
            .filter(r -> !DeliveryRequestDtos.DRAFT.equals(r.status())).map(r -> toDto(r, s, false, true, issuerFlag, vctx, memo)).toList();
        return new RoundsResponse(orderRef(s), dtos, List.of(), false, "ฝ่ายขายเจ้าของงานเป็นผู้ขอออกใบกำกับ", null);
    }

    /**
     * Record goods delivered against this INVOICED round: sales (the delivery-write rule) or any warehouse staff. The
     * quantity rules, the tax-invoice rule and every stage effect are TicketService's (one flow, not a copy). Answers
     * the round as the caller reads it, so the screen refreshes without reading the deal.
     */
    @Transactional
    public RoundDto recordDelivery(long rid, RoundDeliveryRequest request, UserPrincipal actor) {
        var round = rounds.findById(rid).orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "ไม่พบคำขอส่งของที่ขอ"));
        // The warehouse acts only on a round it can read: never a draft, never a deal that was not sent to it. Checked
        // before anything is written; the whole call is one transaction, so a refused answer leaves no delivery behind.
        // Request #141 (owner, 2026-12-16): recording that goods left is the warehouse manager's act alone. Sales, the CEO,
        // import and every other warehouse person get 403, whatever the deal.
        if (!ticketService.canRecordGoods(actor)) {
            throw new ApiException(HttpStatus.FORBIDDEN, FORBIDDEN);
        }
        requireWarehouseRead(round);
        if (!rounds.hasSentRound(round.ticketId())) {
            throw new ApiException(HttpStatus.FORBIDDEN, FORBIDDEN);
        }
        if (round.invoicedOutside() && round.warehouseCheckedAt() == null) {
            throw new ApiException(HttpStatus.CONFLICT, "ตรวจเอกสารของคำขอนี้ก่อน จึงจะบันทึกการส่งของได้");
        }
        // The trip's lock comes before the deal's, as in DeliveryTripService#deliver, so the two never wait on each other.
        Long onTrip = rounds.lockOpenTripOf(rid).orElse(null);
        if (request != null && Boolean.TRUE.equals(request.complete()) && rounds.lines(rid).isEmpty()) {
            return finishWithoutLines(round, onTrip, request, actor);
        }
        ticketService.recordRoundDelivery(round.ticketId(), rid, request, actor);
        if (onTrip != null && rounds.lines(rid).stream().noneMatch(l -> l.coveredQty().compareTo(l.deliveredQty()) > 0)) {
            // Spec 0023 p11: a delivery that finishes the request also finishes its stop, and the trip when no stop is left.
            rounds.markDeliveredOnTrip(onTrip, rid);
            rounds.settleTrip(onTrip);
        }
        applyStatusWithRecord(rid, round, request == null ? null : request.shipStatus(), actor);
        boolean grant = holdsGrant(actor);
        return toDto(rounds.findById(rid).orElseThrow(), summary(round.ticketId()), false, true, grant, voidCtx(round.ticketId(), grant), memoFor(actor));
    }

    /** What an undo would take back: the newest delivery record of the request (the undo dialog reads it). Manager only. */
    @Transactional(readOnly = true)
    public DeliveryRequestDtos.LatestDeliveryDto latestDelivery(long rid, UserPrincipal actor) {
        if (!ticketService.canRecordGoods(actor)) {
            throw new ApiException(HttpStatus.FORBIDDEN, FORBIDDEN);
        }
        rounds.findById(rid).orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "ไม่พบคำขอส่งของที่ขอ"));
        var rec = rounds.latestRecord(rid).orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "คำขอนี้ไม่มีการบันทึกการส่งสินค้า"));
        return new DeliveryRequestDtos.LatestDeliveryDto(rec.deliveryId(), rec.deliveredOn(), rec.total(), rec.deliveredByName(),
            rec.recipientName(), rec.onlyOne(), rec.lines().stream().map(l -> new DeliveryRequestDtos.LatestDeliveryLineDto(l.description(), l.qty())).toList());
    }

    /**
     * Take back the newest delivery record of a request (request #141, owner ruling 2026-12-16): the manager only, one record at a
     * time. In one transaction, trip then deal as everywhere else, it reverses what the record did: the quantities on the lines,
     * the deal's fulfilment and the stage the record advanced, the stop on a trip, and the request's own status. The record moves to
     * an archive with who undid it and when; both histories get a new event; the sales owner hears of it, and account when the
     * record had completed the delivery. Refused where it would rewrite finished money work. The tax invoice is never touched.
     */
    @Transactional
    public RoundDto undoLatestDelivery(long rid, UserPrincipal actor) {
        if (!ticketService.canRecordGoods(actor)) {
            throw new ApiException(HttpStatus.FORBIDDEN, FORBIDDEN);
        }
        var peek = rounds.findById(rid).orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "ไม่พบคำขอส่งของที่ขอ"));
        requireWarehouseRead(peek);
        rounds.lockDeliveredTripsOf(rid); // the trip before the deal
        tickets.lockTicketForUpdate(peek.ticketId());
        var round = rounds.findById(rid).orElseThrow();
        var rec = rounds.latestRecord(rid).orElseThrow(() -> new ApiException(HttpStatus.CONFLICT, "คำขอนี้ไม่มีการบันทึกการส่งสินค้าให้ยกเลิก"));
        TicketSummaryDto s = summary(round.ticketId());
        if (!DealLifecycle.ACTIVE.equals(s.lifecycle())) {
            throw new ApiException(HttpStatus.CONFLICT, "ยกเลิกการบันทึกไม่ได้ เพราะงานนี้ไม่ได้อยู่ในสถานะดำเนินการแล้ว กรุณาติดต่อฝ่ายบัญชี");
        }
        if (s.closeConfirmedAt() != null) {
            throw new ApiException(HttpStatus.CONFLICT, "ยกเลิกการบันทึกไม่ได้ เพราะฝ่ายบัญชียืนยันพร้อมปิดงานแล้ว กรุณาติดต่อฝ่ายบัญชี");
        }
        if (rounds.hasActiveCommission(s.id())) {
            throw new ApiException(HttpStatus.CONFLICT, "ยกเลิกการบันทึกไม่ได้ เพราะงานนี้มีคอมมิชชันแล้ว กรุณาติดต่อฝ่ายบัญชี");
        }
        boolean wasComplete = FulfilmentStatus.FULLY_DELIVERED.equals(s.fulfillmentStatus());
        // The stage moves the CURRENT completion made on its own (unbroken run right after its DELIVERY_COMPLETED event). A deal
        // paid in full before delivery went to CLOSED_PAID with it: nobody at accounting confirmed anything, so that is undone too.
        // A CLOSED_PAID that came later (accounting recorded the last payment days after) is not part of the run and is refused.
        var moves = wasComplete ? rounds.completionStageMoves(s.id()) : java.util.List.<DeliveryRequestRepository.StageMove>of();
        boolean closedByThisRecord = DealStage.CLOSED_PAID.equals(s.salesStage()) && wasComplete
            && moves.stream().anyMatch(m -> DealStage.CLOSED_PAID.equals(m.to()));
        if (DealStage.CLOSED_PAID.equals(s.salesStage()) && !closedByThisRecord) {
            throw new ApiException(HttpStatus.CONFLICT, "ยกเลิกการบันทึกไม่ได้ เพราะงานนี้ปิดงานแล้ว และไม่ได้ปิดอัตโนมัติจากการส่งสินค้าครั้งนี้ กรุณาติดต่อฝ่ายบัญชี");
        }
        // The stage before the completion advanced the deal; no move of its own means the stage is left alone.
        String stageBefore = null;
        if (wasComplete && (DealStage.DELIVERED.equals(s.salesStage()) || closedByThisRecord) && !moves.isEmpty()) {
            stageBefore = moves.get(0).from();
            if (stageBefore != null && (DealStage.DELIVERED.equals(stageBefore) || DealStage.CLOSED_PAID.equals(stageBefore))) {
                stageBefore = null;
            }
        }
        if (closedByThisRecord && stageBefore == null) {
            throw new ApiException(HttpStatus.CONFLICT, "ยกเลิกการบันทึกไม่ได้ เพราะย้อนขั้นของงานกลับไปก่อนส่งสินค้าไม่ได้ กรุณาติดต่อฝ่ายบัญชี");
        }
        // Every delivered stop of the request goes with the undo only when the request was finished: a stop is marked delivered
        // only after nothing is left on it (recordDelivery and DeliveryTripService#deliver both record the rest first).
        boolean requestFinished = rounds.lines(rid).stream().noneMatch(l -> l.coveredQty().compareTo(l.deliveredQty()) > 0);
        rounds.archiveRecord(rec.deliveryId(), actor.id());
        // The deal's fulfilment: what the record stored, else what the remaining facts support, never a guess.
        // Another record on the deal (this request's earlier one, or another request's) means goods are still delivered, so never
        // replay a snapshot taken before it: the deal is partly delivered. The snapshot applies only when this was the last record.
        // With no record left, a snapshot that says (partly) delivered is stale (another undo already took those goods back): derive it.
        String prev = rec.prevFulfillmentStatus();
        if (prev != null && (FulfilmentStatus.PARTIALLY_DELIVERED.equals(prev) || FulfilmentStatus.FULLY_DELIVERED.equals(prev))) {
            prev = null;
        }
        String fulfilment = rounds.recordCountOfTicket(s.id()) > 0 ? FulfilmentStatus.PARTIALLY_DELIVERED : prev;
        if (fulfilment == null) {
            fulfilment = rounds.recordCountOfTicket(s.id()) > 0 ? FulfilmentStatus.PARTIALLY_DELIVERED
                : rounds.stockCoversAllLines(s.id()) ? FulfilmentStatus.FROM_STOCK
                : rounds.hasGoodsReceivedEvent(s.id()) ? FulfilmentStatus.GOODS_RECEIVED : null;
        }
        tickets.updateFulfillmentStatus(s.id(), fulfilment);
        // The stage the record advanced the deal to (DELIVERED, or CLOSED_PAID when paid in full before), put back to what it was.
        if (stageBefore != null) {
            tickets.updateSalesStage(s.id(), stageBefore);
            tickets.addEvent(s.id(), actor.id(), actor.name(), TicketEventKind.STAGE_CHANGED, s.salesStage(), stageBefore,
                "ย้อนขั้นตอนเพราะยกเลิกการบันทึกการส่งสินค้า");
        }
        // The stop on a trip no longer counts as delivered, and the request goes back to no stated status: not yet scheduled, in the queue.
        if (requestFinished) {
            rounds.clearDeliveredStops(rid);
        }
        if (round.shipStatus() != null && isDeliveredGroup(round.shipStatus())) {
            rounds.setShipStatus(rid, null, round.shipRemark());
        }
        String what = "ยกเลิกการบันทึกส่งสินค้า " + rec.total().stripTrailingZeros().toPlainString() + " แผ่น วันที่ "
            + th.co.glr.hr.common.ThaiText.date(rec.deliveredOn()) + " (บันทึกโดย " + (rec.deliveredByName() == null ? "-" : rec.deliveredByName()) + ")";
        rounds.addEvent(rid, "DELIVERY_UNDONE", null, what, actor.id(), actor.name());
        String text = "คำขอส่งของ ครั้งที่ " + round.roundNo() + " · " + what;
        tickets.addEvent(s.id(), actor.id(), actor.name(), TicketEventKind.DELIVERY_STATUS_CHANGED, null, null, text);
        String link = "/tickets/" + s.id() + "?tab=ship";
        if (s.createdById() != actor.id()) {
            notifications.notifyEmployeeAtLink(s.createdById(), TicketEventKind.DELIVERY_STATUS_CHANGED,
                actor.name() + " " + what + "\n" + displayCode(s), link);
        }
        if (wasComplete) {
            notifications.notifyByRoleAtLink("account", TicketEventKind.DELIVERY_STATUS_CHANGED,
                actor.name() + " " + what + "\n" + displayCode(s) + "\nงานนี้ยังส่งสินค้าไม่ครบอีกครั้ง ยังไม่ต้องติดตามเก็บเงินส่วนที่เหลือจนกว่าจะส่งครบ",
                "/finance/deals/" + s.id(), actor.id());
        }
        boolean grant = holdsGrant(actor);
        return toDto(rounds.findById(rid).orElseThrow(), summary(round.ticketId()), false, true, grant, voidCtx(round.ticketId(), grant), memoFor(actor));
    }

    /** The status chosen with a delivery (request #141): a delivered-side status, saved only when nothing is left to deliver. */
    private void applyStatusWithRecord(long rid, DeliveryRequestRepository.Row before, String code, UserPrincipal actor) {
        if (code == null || code.isBlank() || !isDeliveredGroup(code) || !usableStatus(code, before.shipStatus())) {
            return;
        }
        if (rounds.lines(rid).stream().anyMatch(l -> l.coveredQty().compareTo(l.deliveredQty()) > 0)) {
            return; // partly delivered: stays in the queue, the status waits
        }
        var round = rounds.findById(rid).orElseThrow();
        if (code.equals(round.shipStatus())) {
            return;
        }
        TicketSummaryDto s = summary(round.ticketId());
        rounds.setShipStatus(rid, code, round.shipRemark());
        rounds.addEvent(rid, "STATUS_SET", code, null, actor.id(), actor.name());
        tickets.addEvent(s.id(), actor.id(), actor.name(), TicketEventKind.DELIVERY_STATUS_CHANGED, null, null,
            "คำขอส่งของ ครั้งที่ " + round.roundNo() + " · สถานะการส่งของ: " + shipLabel(code));
    }

    /**
     * ส่งมอบครบ for an INVOICED request with no item lines (request #141): there are no quantities to record, so the handover
     * is the status itself. Same gates as a recorded delivery (a live deal, the delivery writers or the warehouse), the stop on
     * an open trip finishes with it. Answers the round as {@link #recordDelivery} does.
     */
    private RoundDto finishWithoutLines(DeliveryRequestRepository.Row round, Long onTrip, RoundDeliveryRequest request, UserPrincipal actor) {
        long rid = round.id();
        TicketSummaryDto s = summary(round.ticketId());
        if (!ticketService.canRecordGoods(actor)) { // the one recording gate: the warehouse manager alone (request #141)
            throw new ApiException(HttpStatus.FORBIDDEN, FORBIDDEN);
        }
        tickets.lockTicketForUpdate(round.ticketId());
        round = rounds.findById(rid).orElseThrow();
        if (!DeliveryRequestDtos.INVOICED.equals(round.status()) || !DealLifecycle.ACTIVE.equals(s.lifecycle())
            || !rounds.lines(rid).isEmpty()) {
            throw new ApiException(HttpStatus.CONFLICT, "บันทึกการส่งมอบได้เฉพาะคำขอที่ออกใบกำกับแล้วและงานยังดำเนินอยู่");
        }
        if ("CANCELLED".equals(round.shipStatus())) {
            throw new ApiException(HttpStatus.CONFLICT, "คำขอนี้ยกเลิกแล้ว บันทึกการส่งมอบไม่ได้");
        }
        // The status she chose with the record when it is on the delivered side, else the built-in one.
        String code = request.shipStatus() != null && isDeliveredGroup(request.shipStatus()) && usableStatus(request.shipStatus(), round.shipStatus())
            ? request.shipStatus() : "DELIVERED";
        if (!isDeliveredGroup(round.shipStatus())) {
            rounds.setShipStatus(rid, code, round.shipRemark());
            rounds.addEvent(rid, "STATUS_SET", code, null, actor.id(), actor.name());
            // No quantities are recorded, so the receiver and the day go into the history text.
            String who = request.recipientName() == null || request.recipientName().isBlank() ? "" : " · ผู้รับ: " + request.recipientName().trim();
            String day = request.deliveredOn() == null ? "" : " · วันที่ส่ง: " + request.deliveredOn();
            tickets.addEvent(s.id(), actor.id(), actor.name(), TicketEventKind.DELIVERY_STATUS_CHANGED, null, null,
                "คำขอส่งของ ครั้งที่ " + round.roundNo() + " · สถานะการส่งของ: " + shipLabel(code) + who + day);
        }
        if (onTrip != null) {
            rounds.markDeliveredOnTrip(onTrip, rid);
            rounds.settleTrip(onTrip);
        }
        if (WarehouseStaff.is(actor)) {
            boolean grant = holdsGrant(actor);
            return toDto(rounds.findById(rid).orElseThrow(), s, false, true, grant, voidCtx(round.ticketId(), grant), memoFor(actor));
        }
        return listFor(round.ticketId(), actor).rounds().stream().filter(d -> d.id() == rid).findFirst().orElseThrow();
    }

    /** The warehouse manager switches an INVOICED round with goods left between pickup and delivery (the customer changed
     * their mind). A round on an open trip must leave the trip before it becomes a pickup. */
    @Transactional
    public RoundDto setPickup(long rid, boolean pickup, UserPrincipal actor) {
        if (!WarehouseStaff.is(actor) || !WarehouseStaff.managerRecipientIds(employees).contains(actor.id())) {
            throw new ApiException(HttpStatus.FORBIDDEN, FORBIDDEN);
        }
        var round = rounds.findById(rid).orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "ไม่พบคำขอส่งของที่ขอ"));
        TicketSummaryDto s = summary(round.ticketId());
        tickets.lockTicketForUpdate(round.ticketId());
        round = rounds.findById(rid).orElseThrow();
        if (round.customerPickup() != pickup) {
            boolean goodsLeft = workLeft(rid, round);
            if (!DeliveryRequestDtos.INVOICED.equals(round.status()) || !DealLifecycle.ACTIVE.equals(s.lifecycle()) || !goodsLeft) {
                throw new ApiException(HttpStatus.CONFLICT, "เปลี่ยนวิธีรับของได้เฉพาะคำขอที่ออกใบกำกับแล้วและยังมีของเหลือ");
            }
            if (pickup && rounds.onOpenTrip(rid)) {
                throw new ApiException(HttpStatus.CONFLICT, "ออเดอร์นี้อยู่ในรอบรถ กรุณานำออกจากรอบรถก่อน");
            }
            rounds.setCustomerPickup(rid, pickup);
        }
        boolean grant = holdsGrant(actor);
        return toDto(rounds.findById(rid).orElseThrow(), s, false, true, grant, voidCtx(round.ticketId(), grant), plannerMemo());
    }

    /**
     * Whether the request still has work to do. With item lines: goods covered and not yet delivered. A request with no
     * lines (imported from the tax invoice register) has no quantity to count, so it is finished only when its ship status
     * is on the delivered side of the catalog or a stop of it on a trip was delivered. Mirrors {@code DeliveryTripRepository.WORK_LEFT}.
     */
    private boolean workLeft(long rid, DeliveryRequestRepository.Row round) {
        var lines = rounds.lines(rid);
        if (lines.isEmpty()) {
            return !isDeliveredGroup(round.shipStatus()) && !rounds.hasDeliveredStop(rid);
        }
        return lines.stream().anyMatch(l -> l.coveredQty().compareTo(l.deliveredQty()) > 0);
    }

    /** ยังไม่ระบุสถานะ in the picker (spec 0023): clears the stated status; nothing else moves. */
    private static final String UNSET = "UNSET";

    private static final Map<String, String> SHIP_LABEL = Map.of("BY_ROUND", "ตามรอบรถ", "PICKUP_WAREHOUSE", "รับเองที่โกดัง",
        "PICKUP_SHOWROOM", "รับเองที่โชว์รูม", "DELIVERED", "ส่งมอบสินค้าเรียบร้อย", "DAMAGED", "สินค้าชำรุด (รอส่งเปลี่ยน ทดแทน)",
        "DOC_CORRECTED", "แก้ไขเอกสาร", "CANCELLED", "ยกเลิก", "OTHER", "อื่น ๆ", UNSET, "ยังไม่ระบุสถานะ");

    /** Trimmed reason of 5 to 1000 characters, or a 400 saying {@code what}. */
    private static String requiredReason(String reason, String what) {
        String r = reason == null ? "" : reason.trim();
        if (r.length() < 5 || r.length() > 1000) {
            throw new ApiException(HttpStatus.BAD_REQUEST, what + " (5 ถึง 1,000 ตัวอักษร)");
        }
        return r;
    }

    /**
     * Sets the delivery status of a round (spec 0015 S2). The job's delivery writers and the warehouse planner may; only the
     * planner may cancel. A document correction and a cancel need a reason. One history row per accepted call, a bell to the
     * rep who asked and the job owner (an email too for a cancel, a correction and damaged goods), none to the actor. A pickup status sets
     * customer_pickup and takes the round off an open trip; BY_ROUND clears customer_pickup. The round's document status stays.
     */
    @Transactional
    public RoundDto setShipStatus(long rid, DeliveryRequestDtos.ShipStatusRequest request, UserPrincipal actor) {
        var peek = rounds.findById(rid).orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "ไม่พบคำขอส่งของที่ขอ"));
        TicketSummaryDto s = summary(peek.ticketId());
        boolean planner = WarehouseStaff.isPlanner(actor, employees);
        // Request #141 (owner, 2026-12-16): the status is the warehouse manager's. Sales reads it and says only pickup or
        // delivery on the request it sends.
        if (!planner) {
            throw new ApiException(HttpStatus.FORBIDDEN, FORBIDDEN);
        }
        String status = request == null ? null : request.shipStatus();
        if (status == null || !(UNSET.equals(status) || usableStatus(status, peek.shipStatus()))) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "เลือกสถานะการส่งของ");
        }
        if ("CANCELLED".equals(status) && !planner) {
            throw new ApiException(HttpStatus.FORBIDDEN, "เฉพาะผู้จัดรอบรถของคลังที่ยกเลิกคำขอส่งของได้");
        }
        boolean needsReason = "CANCELLED".equals(status) || "DOC_CORRECTED".equals(status);
        String reason = needsReason ? requiredReason(request.reason(), "ระบุเหตุผล") : null;
        String remark = blankToNull(request.remark());
        if (remark != null && remark.length() > 500) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "หมายเหตุถึงคนขับต้องไม่เกิน 500 ตัวอักษร");
        }
        Long openTrip = null;
        if (status.startsWith("PICKUP_") || "CANCELLED".equals(status) || isDeliveredGroup(status)) {
            openTrip = rounds.lockOpenTripOf(rid).orElse(null); // the trip before the deal, as everywhere else
        }
        tickets.lockTicketForUpdate(peek.ticketId());
        var round = rounds.findById(rid).orElseThrow();
        if (DeliveryRequestDtos.DRAFT.equals(round.status())) {
            // A draft is sales' private work: the warehouse cannot see it, and it has nothing to ship yet.
            throw new ApiException(HttpStatus.CONFLICT, "คำขอนี้ยังไม่ได้ส่งขอออกใบกำกับ");
        }
        if ("CANCELLED".equals(round.shipStatus()) && !planner) {
            throw new ApiException(HttpStatus.FORBIDDEN, "คำขอที่ยกเลิกแล้ว เฉพาะผู้จัดรอบรถของคลังที่เปลี่ยนสถานะได้");
        }
        boolean goodsLeft = workLeft(rid, round);
        if ("CANCELLED".equals(status) && !goodsLeft && !rounds.lines(rid).isEmpty()) {
            throw new ApiException(HttpStatus.CONFLICT, "คำขอนี้ส่งของครบแล้ว ยกเลิกไม่ได้");
        }
        // A request with a recorded delivery goes back to the queue only through the undo (one record at a time). A request with no item
        // lines (an imported row with a status only) changes status freely, both ways: no delivery refusals apply to it.
        boolean wasDone = isDeliveredGroup(round.shipStatus())
            || ((DeliveryRequestDtos.INVOICED.equals(round.status()) || rounds.hasDeliveryRecord(rid)) && !goodsLeft);
        // Damaged goods and a document correction come after a delivery as a rule: they are notes on a delivered request, not a return to
        // the queue. An invoiced request with nothing left stays in ส่งแล้ว with its record whatever the status says.
        boolean noteAfterDelivery = ("DAMAGED".equals(status) || "DOC_CORRECTED".equals(status))
            && (DeliveryRequestDtos.INVOICED.equals(round.status()) || rounds.hasDeliveryRecord(rid)) && !goodsLeft;
        if (wasDone && !noteAfterDelivery && !isDeliveredGroup(status) && !status.equals(round.shipStatus()) && !rounds.lines(rid).isEmpty() && rounds.hasDeliveryRecord(rid)) {
            throw new ApiException(HttpStatus.CONFLICT, "บันทึกการส่งสินค้าไว้แล้ว ให้ใช้ ย้ายกลับไปคิวรอส่ง (ยกเลิกการบันทึกล่าสุด) แทน");
        }
        if (wasDone && !isDeliveredGroup(status) && rounds.lines(rid).isEmpty()) {
            rounds.clearDeliveredStops(rid); // a request with no lines is finished through its stop too: back to the queue clears it
        }
        // A status on the delivered side says the goods left: with goods still to deliver the manager records the delivery first
        // (the screen does both in one step). A request with no item lines has nothing to record.
        if (isDeliveredGroup(status) && goodsLeft && !rounds.lines(rid).isEmpty()) {
            throw new ApiException(HttpStatus.CONFLICT, "ยังมีสินค้าค้างส่ง กรุณาบันทึกการส่งสินค้าก่อน");
        }
        // The pickup flag follows the status only where setPickup would allow it: an INVOICED round with goods left on a live deal.
        boolean pickupAllowed = planner && DeliveryRequestDtos.INVOICED.equals(round.status())
            && DealLifecycle.ACTIVE.equals(s.lifecycle()) && goodsLeft;
        rounds.setShipStatus(rid, UNSET.equals(status) ? null : status, remark);
        if (status.startsWith("PICKUP_")) {
            stopLeft(rid, rounds.removeFromOpenTrip(rid), "ลูกค้ามารับเอง ไม่ต้องส่งแล้ว", actor);
            if (pickupAllowed) {
                rounds.setCustomerPickup(rid, true);
            }
        } else if ("BY_ROUND".equals(status)) {
            if (pickupAllowed) {
                rounds.setCustomerPickup(rid, false);
            }
        } else if (isDeliveredGroup(status) && openTrip != null && rounds.lines(rid).isEmpty()) {
            // Nothing to count on a request with no lines: delivered by hand also finishes its stop on the open trip.
            rounds.markDeliveredOnTrip(openTrip, rid);
            rounds.settleTrip(openTrip);
        } else if ("CANCELLED".equals(status)) {
            stopLeft(rid, rounds.removeFromOpenTrip(rid), "ยกเลิกคำขอส่งของ", actor);
            if (round.customerPickup()) {
                rounds.setCustomerPickup(rid, false);
            }
        }
        String kind = "CANCELLED".equals(status) ? "CANCEL" : "DOC_CORRECTED".equals(status) ? "DOC_CORRECTION" : "STATUS_SET";
        rounds.addEvent(rid, kind, UNSET.equals(status) ? null : status, reason, actor.id(), actor.name());
        String eventKind = "CANCEL".equals(kind) ? TicketEventKind.DELIVERY_CANCELLED
            : "DOC_CORRECTION".equals(kind) ? TicketEventKind.DELIVERY_DOC_CORRECTED : TicketEventKind.DELIVERY_STATUS_CHANGED;
        String text = "คำขอส่งของ ครั้งที่ " + round.roundNo() + " · สถานะการส่งของ: " + shipLabel(status)
            + (reason == null ? "" : " · เหตุผล: " + reason)
            // What is damaged is typed in the remark; the history keeps it after the remark is replaced.
            + ("DAMAGED".equals(status) && remark != null ? " · หมายเหตุ: " + remark : "");
        tickets.addEvent(s.id(), actor.id(), actor.name(), eventKind, null, null, text);
        notifyRequester(s, round, eventKind, displayCode(s) + " " + text, actor,
            !"STATUS_SET".equals(kind) || "DAMAGED".equals(status));
        return toDto(rounds.findById(rid).orElseThrow(), s, ticketService.canWriteDeliveryRounds(s, actor), WarehouseStaff.is(actor),
            holdsGrant(actor), VoidCtx.NONE, planner ? plannerMemo() : new Memo());
    }

    /** A status the manager may choose now: an active one, or the one the request already holds. */
    private boolean usableStatus(String code, String current) {
        if (shipStatuses == null) {
            return DeliveryRequestDtos.SHIP_STATUSES.contains(code);
        }
        return shipStatuses.find(code).map(st -> st.active() || code.equals(current)).orElse(false);
    }

    private boolean isDeliveredGroup(String code) {
        return shipStatuses != null ? shipStatuses.isDeliveredGroup(code) : "DELIVERED".equals(code);
    }

    // ── the status list (request #141): read by anyone signed in, written by the warehouse manager only ────────

    public List<ShipStatusCatalog.Status> shipStatusList(UserPrincipal actor) {
        return shipStatuses == null ? List.of() : shipStatuses.all();
    }

    private void requirePlannerForStatuses(UserPrincipal actor) {
        if (!WarehouseStaff.isPlanner(actor, employees)) {
            throw new ApiException(HttpStatus.FORBIDDEN, FORBIDDEN);
        }
    }

    @Transactional
    public ShipStatusCatalog.Status addShipStatus(String label, String group, UserPrincipal actor) {
        requirePlannerForStatuses(actor);
        return shipStatuses.add(label, group, actor.id());
    }

    @Transactional
    public ShipStatusCatalog.Status updateShipStatus(String code, String label, Boolean active, String group, UserPrincipal actor) {
        requirePlannerForStatuses(actor);
        return shipStatuses.update(code, label, active, group);
    }

    private Memo memoFor(UserPrincipal actor) {
        return WarehouseStaff.isPlanner(actor, employees) ? plannerMemo() : new Memo();
    }

    private static Memo plannerMemo() {
        Memo m = new Memo();
        m.planner = true;
        return m;
    }

    /** The rep who asked for the round and the job owner (when different), never the actor. Bell only unless {@code mail}. */
    private void notifyRequester(TicketSummaryDto s, DeliveryRequestRepository.Row round, String type, String message,
                                 UserPrincipal actor, boolean mail) {
        java.util.Set<Long> told = new java.util.LinkedHashSet<>();
        if (round.requestedById() != null) {
            told.add(round.requestedById());
        }
        told.add(s.createdById());
        told.remove(actor.id());
        String link = "/tickets/" + s.id() + "?tab=ship";
        told.forEach(id -> {
            if (mail) {
                notifications.notifyEmployeeAtLink(id, type, message, link);
            } else {
                notifications.notifyEmployeeBellOnly(id, type, message, link);
            }
        });
    }

    /** A voided invoice or a replaced invoice file is a document correction: one history row (the notice and mail come from the caller). */
    private void recordDocCorrection(TicketSummaryDto s, DeliveryRequestRepository.Row round, String reason, String what,
                                     UserPrincipal actor) {
        rounds.addEvent(round.id(), "DOC_CORRECTION", null, reason, actor.id(), actor.name());
    }

    /**
     * ตามรอบรถ chosen on the delivery form (spec 0023). The caller (DeliveryTripService#schedule) has checked the planner. The
     * round must be INVOICED and not cancelled. Sets BY_ROUND and clears a customer pickup the way {@link #setShipStatus}
     * would, writes history only when the status changes, and sends no notice: the trip's own notice tells sales.
     */
    @Transactional
    public void markByRound(long rid, UserPrincipal actor) {
        var peek = rounds.findById(rid).orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "ไม่พบคำขอส่งของที่ขอ"));
        TicketSummaryDto s = summary(peek.ticketId());
        tickets.lockTicketForUpdate(peek.ticketId());
        var round = rounds.findById(rid).orElseThrow();
        if (!DeliveryRequestDtos.INVOICED.equals(round.status())) {
            throw new ApiException(HttpStatus.CONFLICT, "จัดรอบรถได้เฉพาะคำขอที่ออกใบกำกับแล้ว");
        }
        if (round.invoicedOutside() && round.warehouseCheckedAt() == null) {
            throw new ApiException(HttpStatus.CONFLICT, "ตรวจเอกสารของคำขอนี้ก่อน จึงจะบันทึกการส่งของได้");
        }
        if ("CANCELLED".equals(round.shipStatus())) {
            throw new ApiException(HttpStatus.CONFLICT, "คำขอนี้ยกเลิกแล้ว จัดรอบรถไม่ได้");
        }
        boolean goodsLeft = workLeft(rid, round);
        if (!goodsLeft) { // finished (delivered, or her own delivered-side status): a trip must not reopen it as ตามรอบรถ
            throw new ApiException(HttpStatus.CONFLICT, "คำขอนี้ส่งของครบแล้ว จัดรอบรถไม่ได้");
        }
        if (round.customerPickup() && DealLifecycle.ACTIVE.equals(s.lifecycle()) && goodsLeft) {
            rounds.setCustomerPickup(rid, false);
        }
        if (!"BY_ROUND".equals(round.shipStatus())) {
            // As the status sheet does: a damage description (or an "other" remark) is not a note for the driver.
            boolean describesTheOldStatus = "DAMAGED".equals(round.shipStatus()) || "OTHER".equals(round.shipStatus());
            rounds.setShipStatus(rid, "BY_ROUND", describesTheOldStatus ? null : round.shipRemark());
            rounds.addEvent(rid, "STATUS_SET", "BY_ROUND", null, actor.id(), actor.name());
            tickets.addEvent(s.id(), actor.id(), actor.name(), TicketEventKind.DELIVERY_STATUS_CHANGED, null, null,
                "คำขอส่งของ ครั้งที่ " + round.roundNo() + " · สถานะการส่งของ: " + shipLabel("BY_ROUND"));
        }
    }

    /**
     * ส่งของแล้ว on the trip dialog (spec 0023): when the stop's delivery leaves nothing to deliver, the request is
     * ส่งมอบสินค้าเรียบร้อย. Only from BY_ROUND or no status: a damage, correction, other, cancelled or already delivered
     * status stays, and the remark is kept. History only, no notice (the delivery itself tells sales). The caller holds the
     * trip's lock and has checked the planner.
     */
    @Transactional
    public void markDeliveredByTrip(long rid, UserPrincipal actor) {
        var peek = rounds.findById(rid).orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "ไม่พบคำขอส่งของที่ขอ"));
        TicketSummaryDto s = summary(peek.ticketId());
        tickets.lockTicketForUpdate(peek.ticketId());
        var round = rounds.findById(rid).orElseThrow();
        boolean open = round.shipStatus() == null || "BY_ROUND".equals(round.shipStatus());
        // Deliberately not workLeft: a request with no lines has nothing to count here, the stop's own delivery finishes it.
        boolean goodsLeft = rounds.lines(rid).stream().anyMatch(l -> l.coveredQty().compareTo(l.deliveredQty()) > 0);
        if (!open || goodsLeft || !DeliveryRequestDtos.INVOICED.equals(round.status())) {
            return;
        }
        rounds.setShipStatus(rid, "DELIVERED", round.shipRemark());
        rounds.addEvent(rid, "STATUS_SET", "DELIVERED", null, actor.id(), actor.name());
        tickets.addEvent(s.id(), actor.id(), actor.name(), TicketEventKind.DELIVERY_STATUS_CHANGED, null, null,
            "คำขอส่งของ ครั้งที่ " + round.roundNo() + " · สถานะการส่งของ: " + shipLabel("DELIVERED"));
    }

    /**
     * The delivery form's own fields (spec 0023 p5): the warehouse fills or corrects whom to call, their phone, the place and its
     * map link, on the round's existing delivery fields (the same ones sales writes). A null field is left as stored, a blank
     * one clears it; the first contact is the one the form shows, any others stay. One history line says what changed (and the
     * job's history with it); nothing is written, and no line, when nothing differs. The caller has checked the planner.
     */
    @Transactional
    public void correctDelivery(long rid, String contactName, String contactPhone, String address, String mapUrl, UserPrincipal actor) {
        var round = rounds.findById(rid).orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "ไม่พบคำขอส่งของที่ขอ"));
        List<String> said = new java.util.ArrayList<>();
        List<DeliveryRequestDtos.DeliveryContact> contacts = new java.util.ArrayList<>(round.deliveryContacts());
        DeliveryRequestDtos.DeliveryContact first = contacts.isEmpty() ? null : contacts.get(0);
        String name = contactName == null ? (first == null ? null : first.name()) : bounded(contactName, 120, "ชื่อผู้ติดต่อ");
        String phone = contactPhone == null ? (first == null ? null : first.phone()) : bounded(contactPhone, 40, "เบอร์โทร");
        if (!java.util.Objects.equals(name, first == null ? null : first.name()) || !java.util.Objects.equals(phone, first == null ? null : first.phone())) {
            if (name == null && phone != null) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "ใส่ชื่อผู้ติดต่อ");
            }
            if (name == null) {
                contacts.remove(0);
            } else {
                boolean sameName = first != null && name.equals(first.name());
                var next = new DeliveryRequestDtos.DeliveryContact(name, first == null ? null : first.role(), phone,
                    sameName ? first.contactId() : null);
                if (first == null) {
                    contacts.add(0, next);
                } else {
                    contacts.set(0, next);
                }
            }
            rounds.setDeliveryContacts(rid, contacts);
            said.add("ผู้ติดต่อ " + (first == null ? "ไม่ระบุ" : contactLine(first)) + " → " + (name == null ? "ไม่ระบุ" : contactLine(name, phone)));
        }
        if (address != null) {
            String next = bounded(address, 1000, "ที่อยู่ส่งของ");
            if (!java.util.Objects.equals(next, round.deliveryAddress())) {
                rounds.setDeliveryAddress(rid, next == null ? null : "TYPED", next);
                said.add("สถานที่ส่ง " + (round.deliveryAddress() == null ? "ไม่ระบุ" : oneLine(round.deliveryAddress())) + " → " + (next == null ? "ไม่ระบุ" : oneLine(next)));
            }
        }
        if (mapUrl != null) {
            String next = bounded(mapUrl, 1000, "ลิงก์แผนที่");
            if (next != null && !MAP_URL.matcher(next).matches()) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "ลิงก์แผนที่ต้องขึ้นต้นด้วย http:// หรือ https://");
            }
            if (!java.util.Objects.equals(next, round.deliveryMapUrl())) {
                rounds.setDeliveryMapUrl(rid, next);
                said.add(next == null ? "นำลิงก์แผนที่ออก" : "ลิงก์แผนที่ " + (round.deliveryMapUrl() == null ? "ไม่ระบุ" : "เดิม") + " → ใหม่");
            }
        }
        if (!said.isEmpty()) {
            recordTripEvent(rid, "TRIP_EDITED", "คลังแก้ข้อมูลการจัดส่ง · " + String.join(" · ", said), actor);
        }
    }

    private static String contactLine(DeliveryRequestDtos.DeliveryContact c) {
        return contactLine(c.name(), c.phone());
    }

    private static String contactLine(String name, String phone) {
        return java.util.stream.Stream.of(name, phone).filter(v -> v != null && !v.isBlank()).collect(java.util.stream.Collectors.joining(" "));
    }

    private static String oneLine(String text) {
        String a = text.strip().replaceAll("\\s+", " ");
        return a.length() > 60 ? a.substring(0, 59) + "…" : a;
    }

    /** What happened to a round on a รอบรถ (spec 0023 p9): one row in the round's history (TRIP_PLANNED, TRIP_DELAYED,
     * TRIP_EDITED or TRIP_CANCELLED) and one in the job's. No notice here: the trip service tells sales itself. */
    public void recordTripEvent(long rid, String kind, String text, UserPrincipal actor) {
        var round = rounds.findById(rid).orElseThrow();
        String reason = text.length() > 1000 ? text.substring(0, 1000) : text;
        rounds.addEvent(rid, kind, null, reason, actor.id(), actor.name());
        tickets.addEvent(round.ticketId(), actor.id(), actor.name(), TicketEventKind.DELIVERY_TRIP_CHANGED, null, null,
            "คำขอส่งของ ครั้งที่ " + round.roundNo() + " · " + text);
    }

    /** Where the round goes and whom to call, one line for a notice: the address's first line, then each contact. */
    public String placeAndContact(long rid) {
        var round = rounds.findById(rid).orElseThrow();
        String place = round.deliveryAddress() == null || round.deliveryAddress().isBlank() ? null
            : round.deliveryAddress().strip().split("\\R", 2)[0];
        String contacts = (round.deliveryContacts() == null ? List.<DeliveryRequestDtos.DeliveryContact>of() : round.deliveryContacts())
            .stream().map(c -> java.util.stream.Stream.of(c.name(), c.phone()).filter(v -> v != null && !v.isBlank())
                .collect(java.util.stream.Collectors.joining(" ")))
            .filter(v -> !v.isBlank()).collect(java.util.stream.Collectors.joining(", "));
        return java.util.stream.Stream.of(place == null ? null : "ส่งที่ " + place, contacts.isEmpty() ? null : "ติดต่อ " + contacts)
            .filter(java.util.Objects::nonNull).collect(java.util.stream.Collectors.joining(" · "));
    }

    /** The round's files that count toward the per-round limit: system documents and retired proofs do not. */
    private long countedFiles(long rid) {
        return rounds.files(rid).stream()
            .filter(f -> !AttachType.SYSTEM_DOC.equals(f.kind()) && !AttachType.DELIVERY_PROOF_REMOVED.equals(f.kind())).count();
    }

    /** Whoever may attach proof of delivery ({@link #addFile}): any warehouse person, or the job's delivery writers. The
     * round is locked and re-read, and must be INVOICED. */
    private DeliveryRequestRepository.Row lockedProofRound(long rid, UserPrincipal actor) {
        var round = rounds.findById(rid).orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "ไม่พบคำขอส่งของที่ขอ"));
        if (WarehouseStaff.is(actor)) {
            requireWarehouseRead(round);
        } else {
            requireWrite(summary(round.ticketId()), actor);
        }
        tickets.lockTicketForUpdate(round.ticketId());
        round = rounds.findById(rid).orElseThrow();
        if (!DeliveryRequestDtos.INVOICED.equals(round.status())) {
            throw new ApiException(HttpStatus.CONFLICT, "แก้หลักฐานส่งมอบได้เฉพาะคำขอที่ออกใบกำกับแล้ว");
        }
        return round;
    }

    private String requireProof(long rid, long attachmentId) {
        return rounds.proofFileName(rid, attachmentId).orElseThrow(() ->
            new ApiException(HttpStatus.CONFLICT, "ไฟล์หลักฐานนี้ถูกเปลี่ยนไปแล้ว กรุณาโหลดหน้าใหม่"));
    }

    /**
     * A wrong proof of delivery swapped for the right one (spec 0023 p10), soft like {@link #replaceInvoiceFile}: the old row
     * becomes DELIVERY_PROOF_REMOVED and stays downloadable; the new file is the proof. One history row each side.
     */
    @Transactional
    public RoundDto replaceProof(long rid, MultipartFile file, long replaces, UserPrincipal actor) {
        var round = lockedProofRound(rid, actor);
        String oldName = requireProof(rid, replaces);
        String mime = allowedMime(file);
        FileStorageService.StoredFile stored = fileStorage.store("tickets", round.ticketId(), file, Set.of());
        fileStorage.deleteOnRollback(stored);
        boolean warehouse = WarehouseStaff.is(actor);
        rounds.retireProof(replaces);
        attachments.save(round.ticketId(), null, stored.fileName(), stored.filePath(), mime, stored.fileSize(),
            AttachType.DELIVERY_PROOF, actor.id(), rid, warehouse ? "WAREHOUSE" : "SALES");
        proofChanged(round, "PROOF_REPLACED", "เปลี่ยนหลักฐานส่งมอบ จาก " + oldName + " เป็น " + stored.fileName()
            + " · ไฟล์เดิมยังเปิดดูได้", actor);
        return proofDto(rid, actor);
    }

    /** A proof of delivery attached by mistake taken off the round (spec 0023 p10); the file stays, marked removed. */
    @Transactional
    public RoundDto removeProof(long rid, long attachmentId, UserPrincipal actor) {
        var round = lockedProofRound(rid, actor);
        String oldName = requireProof(rid, attachmentId);
        rounds.retireProof(attachmentId);
        proofChanged(round, "PROOF_REMOVED", "นำหลักฐานส่งมอบ " + oldName + " ออก · ไฟล์เดิมยังเปิดดูได้", actor);
        return proofDto(rid, actor);
    }

    private void proofChanged(DeliveryRequestRepository.Row round, String kind, String text, UserPrincipal actor) {
        rounds.addEvent(round.id(), kind, null, text.length() > 1000 ? text.substring(0, 1000) : text, actor.id(), actor.name());
        tickets.addEvent(round.ticketId(), actor.id(), actor.name(), TicketEventKind.DELIVERY_PROOF_CHANGED, null, null,
            "คำขอส่งของ ครั้งที่ " + round.roundNo() + " · " + text);
    }

    private RoundDto proofDto(long rid, UserPrincipal actor) {
        var round = rounds.findById(rid).orElseThrow();
        boolean warehouse = WarehouseStaff.is(actor);
        return toDto(round, summary(round.ticketId()), !warehouse, warehouse, false, VoidCtx.NONE, warehouse ? memoFor(actor) : new Memo());
    }

    // Every public overload carries its own @Transactional: a call to `this` skips the Spring proxy.
    @Transactional
    public RoundDto createDraft(long ticketId, Long quotationId, UserPrincipal actor) {
        return createDraft(ticketId, quotationId, null, actor);
    }

    /** {@code customerCode} (spec 0022): optional รหัสลูกค้า for a NEW draft; an open round already there keeps its own. */
    @Transactional
    public RoundDto createDraft(long ticketId, Long quotationId, String customerCode, UserPrincipal actor) {
        TicketSummaryDto s = summary(ticketId);
        requireWrite(s, actor);
        tickets.lockTicketForUpdate(ticketId);
        var existing = rounds.findOpen(ticketId);
        if (existing.isPresent()) {
            return toDto(existing.get(), s, true, false, false, VoidCtx.NONE, writeMemo(actor));
        }
        String blocked = startBlockedReason(s, true, rounds.approvedQuotations(ticketId));
        if (blocked != null) {
            throw new ApiException(HttpStatus.CONFLICT, blocked);
        }
        Long chosen = resolveQuotation(ticketId, quotationId);
        long id = rounds.insertDraft(ticketId, rounds.nextRoundNo(ticketId), chosen, actor.id());
        // Never blocks: an unknown or blank code is ignored (spec 0022).
        String wantedCode = lenientCustomerCode(customerCode);
        if (wantedCode != null) {
            applyCustomerCode(rounds.findById(id).orElseThrow(), ticketId, wantedCode, actor);
        }
        return toDto(rounds.findById(id).orElseThrow(), s, true, false, false, VoidCtx.NONE, writeMemo(actor));
    }

    @Transactional
    public RoundDto update(long rid, UpdateRequest request, UserPrincipal actor) {
        var round = rounds.findById(rid).orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "ไม่พบคำขอส่งของที่ขอ"));
        TicketSummaryDto s = summary(round.ticketId());
        requireWrite(s, actor);
        tickets.lockTicketForUpdate(round.ticketId());
        round = rounds.findById(rid).orElseThrow();
        requireEditable(round);
        Long quotationId = request.quotationId() != null ? validQuotation(round.ticketId(), request.quotationId())
            : round.quotationId();
        String note = request.note() == null || request.note().isBlank() ? null : request.note().trim();
        java.time.LocalDate wanted = request.requestedDate();
        if (wanted != null && !wanted.equals(round.requestedDate())
                && wanted.isBefore(java.time.LocalDate.now(java.time.ZoneId.of("Asia/Bangkok")))) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "วันที่ต้องการให้ส่งต้องไม่เป็นวันย้อนหลัง");
        }
        rounds.updateDraft(rid, quotationId, note, validUnticked(round.ticketId(), request.untickedDocs()));
        saveInvoicePick(round, s, quotationId, request, actor);
        saveDelivery(round, request);
        if (!java.util.Objects.equals(quotationId, round.quotationId())) {
            rounds.setDraftPicks(rid, null); // quotation line ids belong to the old choice
        }
        if (request.lines() != null) {
            savePicks(summary(round.ticketId()), rid, quotationId, request.lines());
        }
        if (wanted != null || Boolean.TRUE.equals(request.clearRequestedDate())) {
            rounds.setRequestedDate(rid, wanted);
        }
        if (request.customerPickup() != null) {
            rounds.setCustomerPickup(rid, request.customerPickup());
        }
        if (request.invoicedOutside() != null) {
            rounds.setInvoicedOutside(rid, request.invoicedOutside());
        }
        return toDto(rounds.findById(rid).orElseThrow(), s, true, false, false, VoidCtx.NONE, writeMemo(actor));
    }

    /** A pick that came from the old quotation's own names does not survive a change to another quotation; then whatever
     * the request says about the pick applies (spec 0014). */
    private void saveInvoicePick(DeliveryRequestRepository.Row round, TicketSummaryDto s, Long quotationId,
                                 UpdateRequest request, UserPrincipal actor) {
        if (round.quotationId() != null && !round.quotationId().equals(quotationId)
                && ("QUOTATION".equals(round.invoiceCustomerSource()) || "DEPOSIT_NOTICE".equals(round.invoiceCustomerSource()))) {
            rounds.setInvoiceCustomer(round.id(), null, null);
        }
        if (Boolean.TRUE.equals(request.clearInvoiceCustomer())) {
            rounds.setInvoiceCustomer(round.id(), null, null);
            return;
        }
        Long customerId = request.invoiceCustomerId();
        String source = request.invoiceCustomerSource();
        if (customerId == null && source == null) {
            return;
        }
        if (source == null || !DeliveryRequestDtos.PICK_SOURCES.contains(source)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ที่มาของลูกค้าไม่ถูกต้อง");
        }
        if (customerId == null || depositNotices.listedBuyer(customerId).isEmpty()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ไม่พบลูกค้าที่เลือก");
        }
        // AC-3 on the server: only a quotation creator searches the customer list. Any other round writer (the CEO, a
        // delivery grant holder) picks one of the round's own choices, with that choice's source.
        if (!DealEntryAccess.canEnterDeal(actor, employees)) {
            var choices = invoiceNameChoices(rounds.findById(round.id()).orElseThrow(), s);
            if (choices.stream().noneMatch(c -> c.customerId() == customerId && c.source().equals(source))) {
                throw new ApiException(HttpStatus.FORBIDDEN, "เลือกได้เฉพาะชื่อในรายการที่ระบบเสนอ");
            }
        }
        rounds.setInvoiceCustomer(round.id(), customerId, source);
    }

    private static final java.util.regex.Pattern MAP_URL = java.util.regex.Pattern.compile("https?://[^\\s]+", java.util.regex.Pattern.CASE_INSENSITIVE);

    /** Feedback #119: where this round goes and whom to call, written on the round only (never the customer record).
     * Each field: null keeps what is stored, a blank text (or an empty list) clears it. A contact picked from the job's
     * list is stored as that record reads now; a typed one as typed. The caller has already checked the writer and that
     * the round is editable. */
    private void saveDelivery(DeliveryRequestRepository.Row round, UpdateRequest request) {
        String source = blankToNull(request.deliveryAddressSource());
        if (source != null && !DeliveryRequestDtos.DELIVERY_ADDRESS_SOURCES.contains(source)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ที่มาของที่อยู่ส่งของไม่ถูกต้อง");
        }
        String address = request.deliveryAddress() == null ? null : bounded(request.deliveryAddress(), 1000, "ที่อยู่ส่งของ");
        String mapUrl = request.deliveryMapUrl() == null ? null : bounded(request.deliveryMapUrl(), 1000, "ลิงก์แผนที่");
        if (mapUrl != null && !MAP_URL.matcher(mapUrl).matches()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ลิงก์แผนที่ต้องขึ้นต้นด้วย http:// หรือ https://");
        }
        List<DeliveryRequestDtos.DeliveryContact> contacts = request.deliveryContacts() == null ? null
            : validContacts(round, request.deliveryContacts());
        if (request.deliveryAddress() != null) {
            rounds.setDeliveryAddress(round.id(), address == null ? null : source, address);
        } else if (source != null) {
            rounds.setDeliveryAddressSource(round.id(), source);
        }
        if (request.deliveryMapUrl() != null) {
            rounds.setDeliveryMapUrl(round.id(), mapUrl);
        }
        if (contacts != null) {
            rounds.setDeliveryContacts(round.id(), contacts);
        }
    }

    private List<DeliveryRequestDtos.DeliveryContact> validContacts(DeliveryRequestRepository.Row round,
                                                                    List<DeliveryRequestDtos.DeliveryContact> wanted) {
        if (wanted.size() > 10) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ใส่ผู้ติดต่อได้ไม่เกิน 10 คน");
        }
        List<DeliveryRequestDtos.DeliveryContact> choices = null;
        List<DeliveryRequestDtos.DeliveryContact> out = new java.util.ArrayList<>();
        for (var c : wanted) {
            if (c == null) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "ข้อมูลผู้ติดต่อไม่ถูกต้อง");
            }
            DeliveryRequestDtos.DeliveryContact kept;
            if (c.contactId() != null) {
                if (choices == null) {
                    choices = rounds.contactChoices(round.ticketId(), round.id());
                }
                // One already on the round stays as stored even when it has left the job's list (another invoice
                // customer, a lost party, a deleted contact): sending the round's list back must not be refused.
                kept = choices.stream().filter(x -> x.contactId().equals(c.contactId())).findFirst()
                    .or(() -> round.deliveryContacts().stream().filter(x -> c.contactId().equals(x.contactId())).findFirst())
                    .orElseThrow(() -> new ApiException(HttpStatus.BAD_REQUEST, "ไม่พบผู้ติดต่อที่เลือก"));
            } else {
                String name = c.name() == null ? null : bounded(c.name(), 120, "ชื่อผู้ติดต่อ");
                if (name == null) {
                    throw new ApiException(HttpStatus.BAD_REQUEST, "ใส่ชื่อผู้ติดต่อ");
                }
                kept = new DeliveryRequestDtos.DeliveryContact(name,
                    c.role() == null ? null : bounded(c.role(), 80, "หน้าที่ของผู้ติดต่อ"),
                    c.phone() == null ? null : bounded(c.phone(), 40, "เบอร์โทร"), null);
            }
            if (!out.contains(kept)) {
                out.add(kept);
            }
        }
        return out;
    }

    /** The warehouse's notice line for where a round goes and whom to call (feedback #119); empty when nothing is set. */
    static String placeText(DeliveryRequestRepository.Row r) {
        StringBuilder out = new StringBuilder();
        if (r.customerPickup()) {
            out.append(" · ลูกค้ามารับเอง");
        } else if (r.deliveryAddress() != null) {
            String a = r.deliveryAddress().replaceAll("\\s+", " ");
            out.append(" · ส่งที่ ").append(a.length() > 80 ? a.substring(0, 79) + "…" : a);
        }
        if (!r.deliveryContacts().isEmpty()) {
            var c = r.deliveryContacts().get(0);
            out.append(" · ติดต่อ ").append(c.name()).append(c.phone() == null ? "" : " " + c.phone());
        }
        return out.toString();
    }

    private static String blankToNull(String v) {
        return v == null || v.isBlank() ? null : v.trim();
    }

    /** Trimmed; null when blank; 400 when longer than {@code max}. */
    private static String bounded(String v, int max, String what) {
        String t = blankToNull(v);
        if (t != null && t.length() > max) {
            throw new ApiException(HttpStatus.BAD_REQUEST, what + "ยาวเกิน " + max + " ตัวอักษร");
        }
        return t;
    }

    /** The one tap choices of an editable round, in this order, each customer once. Nothing is selected from them. */
    private List<InvoiceNameChoice> invoiceNameChoices(DeliveryRequestRepository.Row r, TicketSummaryDto s) {
        Map<Long, String> ids = new java.util.LinkedHashMap<>();
        java.util.function.BiConsumer<Long, String> offer = (id, source) -> {
            if (id != null) {
                ids.putIfAbsent(id, source);
            }
        };
        offer.accept(s.customerId(), "DEAL");
        String quotationNumber = r.quotationNumber();
        if (quotationNumber == null) {
            List<ApprovedQuotationDto> approved = rounds.approvedQuotations(s.id());
            quotationNumber = approved.size() == 1 ? approved.get(0).number() : null;
        }
        if (quotationNumber != null) {
            Long party = depositNotices.quotationPartyCustomerId(s.id(), quotationNumber).orElse(null);
            offer.accept(party, "QUOTATION");
            for (var addressee : rounds.issuedNoticeAddressee(s.id(), quotationNumber)) {
                offer.accept(addressee.orElse(party), "DEPOSIT_NOTICE");
            }
        }
        offer.accept(rounds.previousInvoiceCustomer(s.id(), r.id()).orElse(null), "PREVIOUS_ROUND");
        return ids.entrySet().stream().flatMap(e -> depositNotices.listedBuyer(e.getKey()).stream()
            .map(b -> new InvoiceNameChoice(e.getKey(), b.name(), e.getValue()))).toList();
    }

    /** Who a round is invoiced to, as shown (spec 0014). */
    private record RoundBuyer(String name, String taxId, String branch, String address, boolean fromDeal) {}

    /** The ONE rule for a round's buyer: the copy frozen on its tax invoice; else the pick printed from the customer list;
     * none while an editable round has no pick; else the quotation's buyer (rounds sent before the pick existed). */
    private RoundBuyer roundBuyer(DeliveryRequestRepository.Row r, TicketSummaryDto s, Memo memo) {
        if (DeliveryRequestDtos.INVOICED.equals(r.status()) && r.invoiceCustomerName() != null) {
            return new RoundBuyer(r.invoiceCustomerName(), r.invoiceCustomerTaxId(), r.invoiceCustomerBranch(),
                r.invoiceCustomerAddress(), false);
        }
        if (r.invoiceCustomerId() != null) {
            var b = depositNotices.listedBuyer(r.invoiceCustomerId()).orElseThrow();
            return new RoundBuyer(b.name(), b.taxId(), b.branch(), b.address(), false);
        }
        if (EDITABLE.contains(r.status())) {
            return new RoundBuyer(null, null, null, null, false);
        }
        var q = memo.buyers.computeIfAbsent(String.valueOf(r.quotationNumber()), k -> depositNotices.quotationBuyer(s, r.quotationNumber()));
        return new RoundBuyer(q.name(), q.taxId(), q.branch(), withoutBranch(q), q.fromDeal());
    }

    /** The derived buyer's address is printed with the branch folded in; the round shows the two apart. */
    private static String withoutBranch(th.co.glr.hr.deposit.DepositNoticeService.QuotationBuyer q) {
        String address = q.address();
        if (address != null && q.branch() != null && address.endsWith(" " + q.branch())) {
            address = address.substring(0, address.length() - q.branch().length() - 1);
        }
        return th.co.glr.hr.customer.CustomerPrintRule.addressOnly(address, q.branch(), q.taxId());
    }

    /** The most each line may be on this round: what no sent round covers, or the quotation's lines before the order is
     * confirmed. */
    private List<DeliveryRequestRepository.Coverage> pickable(TicketSummaryDto s, long rid, Long quotationId) {
        if (unconfirmed(s)) {
            Long chosen = quotationId != null ? quotationId : resolveQuotation(s.id(), null);
            return chosen == null ? List.of() : rounds.quotationLines(chosen);
        }
        return rounds.coverage(s.id(), rid).stream().filter(c -> c.remaining().signum() > 0).toList();
    }

    private void savePicks(TicketSummaryDto s, long rid, Long quotationId, List<DeliveryRequestDtos.PickLine> wanted) {
        Map<Long, DeliveryRequestRepository.Coverage> allowed = pickable(s, rid, quotationId).stream()
            .collect(java.util.stream.Collectors.toMap(DeliveryRequestRepository.Coverage::itemId, c -> c));
        Map<Long, BigDecimal> picks = new java.util.LinkedHashMap<>();
        for (DeliveryRequestDtos.PickLine line : wanted) {
            var c = line == null ? null : allowed.get(line.itemId());
            if (c == null || line.qty() == null || line.qty().signum() < 0 || line.qty().stripTrailingZeros().scale() > 2) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "รายการหรือจำนวนไม่ถูกต้อง");
            }
            if (line.qty().compareTo(c.remaining()) > 0) {
                throw overRemaining(c);
            }
            if (picks.put(line.itemId(), line.qty()) != null) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "รายการซ้ำกัน");
            }
        }
        if (!wanted.isEmpty()) {
            // a line the client left out is not in this round
            allowed.keySet().forEach(id -> picks.putIfAbsent(id, BigDecimal.ZERO));
            if (picks.values().stream().allMatch(q -> q.signum() == 0)) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "เลือกจำนวนอย่างน้อย 1 รายการ");
            }
        }
        if (unconfirmed(s)) {
            rounds.setDraftPicks(rid, picks);
        } else {
            rounds.replaceLines(rid, picks.entrySet().stream().filter(e -> e.getValue().signum() > 0)
                .map(e -> new DeliveryRequestRepository.Coverage(e.getKey(), null, null, null, e.getValue())).toList());
            rounds.setDraftPicks(rid, null); // these replace any quotation-keyed picks saved before the confirm
        }
    }

    private static ApiException overRemaining(DeliveryRequestRepository.Coverage c) {
        return new ApiException(HttpStatus.CONFLICT, c.description() + " ส่งได้ไม่เกิน " + qtyText(c.remaining())
            + " กรุณาแก้จำนวนแล้วส่งอีกครั้ง", Map.of("code", "ROUND_QTY_EXCEEDED"));
    }

    private static String qtyText(BigDecimal qty) {
        return qty.stripTrailingZeros().toPlainString();
    }

    /** What send puts on the round: the stored picks rechecked against what is left, or everything left. */
    private List<DeliveryRequestRepository.Coverage> picked(long ticketId, long rid, Map<Long, BigDecimal> picks) {
        List<DeliveryRequestRepository.Coverage> all = rounds.coverage(ticketId, rid);
        if (picks.isEmpty()) {
            return all.stream().filter(c -> c.remaining().signum() > 0).toList();
        }
        List<DeliveryRequestRepository.Coverage> out = new java.util.ArrayList<>();
        for (var c : all) {
            BigDecimal qty = picks.get(c.itemId());
            if (qty == null || qty.signum() == 0) {
                continue;
            }
            if (qty.compareTo(c.remaining()) > 0) {
                throw overRemaining(c);
            }
            out.add(new DeliveryRequestRepository.Coverage(c.itemId(), c.description(), c.unit(), c.qty(), qty));
        }
        return out;
    }

    /** The lines of a round its writer may still edit: every pickable line, with the pick. */
    private List<LineDto> editableLines(DeliveryRequestRepository.Row r, TicketSummaryDto s) {
        boolean unconfirmed = unconfirmed(s);
        Map<Long, BigDecimal> picks = unconfirmed ? rounds.draftPicks(r.id()) : rounds.storedPicks(r.id());
        if (!unconfirmed && picks.isEmpty()) {
            // picked before the order was confirmed: still keyed by quotation line, and send() will honour them
            Map<Long, Long> itemOf = rounds.itemIdByQuotationItem(s.id());
            Map<Long, BigDecimal> mapped = new java.util.HashMap<>();
            rounds.draftPicks(r.id()).forEach((quotationItem, qty) -> {
                if (itemOf.containsKey(quotationItem)) {
                    mapped.put(itemOf.get(quotationItem), qty);
                }
            });
            picks = mapped;
        }
        Map<Long, BigDecimal> shown = picks;
        Map<Long, BigDecimal> available = unconfirmed ? Map.of() : ticketService.availableToDeliver(s.id());
        return pickable(s, r.id(), r.quotationId()).stream().map(c -> {
            BigDecimal pick = shown.isEmpty() ? c.remaining() : shown.getOrDefault(c.itemId(), BigDecimal.ZERO);
            return new LineDto(c.itemId(), c.description(), c.unit(), pick, BigDecimal.ZERO, c.remaining(),
                unconfirmed ? null : available.getOrDefault(c.itemId(), BigDecimal.ZERO));
        }).toList();
    }

    /** One more file on the round: sales may attach while the round is open (draft, sent, returned, forwarded); the
     * warehouse may attach once it is sent, until it is returned or closed (SENT or FORWARDED). Once INVOICED, either
     * may add proof of delivery (kind DELIVERY_PROOF); the delete rule keeps it (a past-SENT round's files are frozen). */
    @Transactional
    public RoundDto addFile(long rid, MultipartFile file, UserPrincipal actor) {
        var round = rounds.findById(rid).orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "ไม่พบคำขอส่งของที่ขอ"));
        TicketSummaryDto s = summary(round.ticketId());
        boolean warehouse = WarehouseStaff.is(actor);
        if (warehouse) {
            requireWarehouseRead(round);
        } else {
            requireWrite(s, actor);
        }
        tickets.lockTicketForUpdate(round.ticketId());
        round = rounds.findById(rid).orElseThrow();
        // An INVOICED round takes proof of delivery (a photo of the signed note) from sales or the warehouse.
        boolean proof = DeliveryRequestDtos.INVOICED.equals(round.status());
        boolean attachable = proof || (warehouse
            ? Set.of(DeliveryRequestDtos.SENT, DeliveryRequestDtos.FORWARDED).contains(round.status())
            : OPEN.contains(round.status()));
        if (!attachable) {
            throw new ApiException(HttpStatus.CONFLICT, "คำขอนี้ปิดแล้ว แนบไฟล์เพิ่มไม่ได้");
        }
        String mime = allowedMime(file);
        if (countedFiles(rid) >= MAX_FILES_PER_ROUND) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "แนบไฟล์ได้ไม่เกิน " + MAX_FILES_PER_ROUND + " ไฟล์ต่อคำขอ");
        }
        FileStorageService.StoredFile stored = fileStorage.store("tickets", round.ticketId(), file, Set.of());
        fileStorage.deleteOnRollback(stored);
        attachments.save(round.ticketId(), null, stored.fileName(), stored.filePath(), mime,
            stored.fileSize(), proof ? AttachType.DELIVERY_PROOF : AttachType.OTHER, actor.id(), rid, warehouse ? "WAREHOUSE" : "SALES");
        return toDto(rounds.findById(rid).orElseThrow(), s, !warehouse, warehouse, false, VoidCtx.NONE, warehouse ? memoFor(actor) : new Memo());
    }

    /** The warehouse passes the round to whoever issues the tax invoice. Only from SENT: 409 once anyone has acted. */
    @Transactional
    public RoundDto forward(long rid, UserPrincipal actor) {
        return forward(rid, null, actor);
    }

    /** {@code plannedShipDate}: when the warehouse plans to ship (optional); the issuer's queue is worked in that order. */
    @Transactional
    public RoundDto forward(long rid, java.time.LocalDate plannedShipDate, UserPrincipal actor) {
        var round = lockedWarehouseRound(rid, actor);
        if (plannedShipDate != null && plannedShipDate.isBefore(java.time.LocalDate.now(java.time.ZoneId.of("Asia/Bangkok")))) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "วันที่จะส่งต้องไม่เป็นวันย้อนหลัง");
        }
        TicketSummaryDto s = summary(round.ticketId());
        // Forwarding hands the round to someone: with nobody to hand it to it would sit forwarded for good.
        // The refusal counts every holder (a warehouse person who is the only one still forwards to themself); only the
        // bell leaves the actor out.
        if (uncheckedOutside(round)) {
            // Spec 0028: the issuers have had the round since it was sent, so the check only records itself (status stays).
            // It needs no issuer to hand over to.
            if (!rounds.markWarehouseChecked(rid, actor.id(), plannedShipDate)) {
                throw new ApiException(HttpStatus.CONFLICT, "เรื่องนี้ถูกดำเนินการแล้ว");
            }
            tickets.addEvent(s.id(), actor.id(), actor.name(), TicketEventKind.DELIVERY_REQUEST_FORWARDED, null, null,
                "คลังตรวจเอกสารแล้ว คำขอส่งของ ครั้งที่ " + round.roundNo());
            return toDto(rounds.findById(rid).orElseThrow(), s, false, true, false, VoidCtx.NONE, memoFor(actor));
        }
        List<Long> holders = TaxInvoiceIssuer.withPlanner(notifications.taxInvoiceIssuerIds(), employees);
        if (holders.isEmpty()) {
            throw new ApiException(HttpStatus.CONFLICT, "ยังไม่มีผู้ออกใบกำกับภาษีในระบบ กรุณาแจ้งผู้ดูแล");
        }
        List<Long> issuers = holders.stream().filter(id -> id != actor.id()).toList();
        rounds.markForwarded(rid, actor.id(), plannedShipDate);
        tickets.addEvent(s.id(), actor.id(), actor.name(), TicketEventKind.DELIVERY_REQUEST_FORWARDED, null, null,
            "ส่งต่อให้ออกใบกำกับ คำขอส่งของ ครั้งที่ " + round.roundNo());
        if (!DeliveryRequestDtos.FORWARDED.equals(round.status())) { // a round already FORWARDED told its issuers at send
            notifications.notifyTaxInvoiceIssuers(issuers, TicketEventKind.DELIVERY_REQUEST_FORWARDED,
                displayCode(s) + " คำขอส่งของ ครั้งที่ " + round.roundNo() + " · " + buyerName(round, s)
                    + " · คลังตรวจเอกสารแล้ว รอออกใบกำกับภาษี",
                "/tickets/" + s.id() + "?view=issue");
        }
        return toDto(rounds.findById(rid).orElseThrow(), s, false, true, false, VoidCtx.NONE, memoFor(actor));
    }

    /** The warehouse changes (or clears) the planned ship date while the round waits for its invoice: only a FORWARDED round. */
    @Transactional
    public RoundDto setPlannedShipDate(long rid, java.time.LocalDate plannedShipDate, UserPrincipal actor) {
        if (!WarehouseStaff.is(actor)) {
            throw new ApiException(HttpStatus.FORBIDDEN, FORBIDDEN);
        }
        var round = rounds.findById(rid).orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "ไม่พบคำขอส่งของที่ขอ"));
        tickets.lockTicketForUpdate(round.ticketId());
        round = rounds.findById(rid).orElseThrow();
        if (!DeliveryRequestDtos.FORWARDED.equals(round.status())) {
            throw new ApiException(HttpStatus.CONFLICT, "แก้วันที่จะส่งได้เฉพาะคำขอที่รอออกใบกำกับ");
        }
        if (plannedShipDate != null && plannedShipDate.isBefore(java.time.LocalDate.now(java.time.ZoneId.of("Asia/Bangkok")))) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "วันที่จะส่งต้องไม่เป็นวันย้อนหลัง");
        }
        rounds.setPlannedShipDate(rid, plannedShipDate);
        TicketSummaryDto s = summary(round.ticketId());
        return toDto(rounds.findById(rid).orElseThrow(), s, false, true, holdsGrant(actor), VoidCtx.NONE, memoFor(actor));
    }

    private static final Map<String, String> RETURN_REASONS = Map.of(
        "ADDRESS_TAX_ID", "ที่อยู่ออกใบกำกับ / เลขผู้เสียภาษี",
        "PAYMENT_PROOF", "สลิป",
        "DELIVERY_DATE_PLACE", "วันและสถานที่ส่ง");

    /** The warehouse sends a round back to sales with a reason (a known code, free text, or both); sales may edit it and
     * send it again. The owner, the keyer and the sender (not the warehouse person) are told, with the reason. */
    @Transactional
    public RoundDto sendBack(long rid, DeliveryRequestDtos.ReturnRequest request, UserPrincipal actor) {
        var round = lockedWarehouseRound(rid, actor);
        refuseIfInvoiced(round);
        List<String> codes = request == null || request.reasonCodes() == null ? List.of()
            : request.reasonCodes().stream().distinct().toList();
        String detail = request == null || request.detail() == null || request.detail().isBlank() ? null
            : request.detail().trim();
        if (codes.contains(null) || !RETURN_REASONS.keySet().containsAll(codes) || (codes.isEmpty() && detail == null)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ระบุเหตุผลที่ส่งกลับ");
        }
        TicketSummaryDto s = summary(round.ticketId());
        // returning it would let the rep pick below what already left
        if (rounds.lines(rid).stream().anyMatch(l -> l.deliveredQty().signum() > 0)) {
            throw new ApiException(HttpStatus.CONFLICT, "คำขอนี้มีการบันทึกส่งของแล้ว ส่งกลับไม่ได้");
        }
        rounds.markReturned(rid, actor.id(), codes, detail);
        String reason = String.join(", ", java.util.stream.Stream.concat(
            codes.stream().map(RETURN_REASONS::get), java.util.stream.Stream.ofNullable(detail)).toList());
        tickets.addEvent(s.id(), actor.id(), actor.name(), TicketEventKind.DELIVERY_REQUEST_RETURNED, null, null,
            "ส่งกลับฝ่ายขาย คำขอส่งของ ครั้งที่ " + round.roundNo() + " · " + reason);
        String message = displayCode(s) + " คำขอส่งของ ครั้งที่ " + round.roundNo() + " · คลังส่งกลับ: " + reason;
        java.util.Set<Long> told = new java.util.LinkedHashSet<>();
        told.add(s.createdById());
        if (s.keyedById() != null) {
            told.add(s.keyedById());
        }
        if (round.requestedById() != null) {
            told.add(round.requestedById());
        }
        told.remove(actor.id());
        told.forEach(id -> notifications.notifyEmployeeAtLink(id, TicketEventKind.DELIVERY_REQUEST_RETURNED, message,
            "/tickets/" + s.id() + "?tab=ship"));
        return toDto(rounds.findById(rid).orElseThrow(), s, false, true, false, VoidCtx.NONE, memoFor(actor));
    }

    /** Spec 0028: a confirmed invoice stays when the warehouse sends back, so an invoiced round cannot be returned until it is voided. */
    private static void refuseIfInvoiced(DeliveryRequestRepository.Row round) {
        if (round.invoicedOutside() && DeliveryRequestDtos.INVOICED.equals(round.status())) {
            throw new ApiException(HttpStatus.CONFLICT, "คำขอนี้ออกใบกำกับแล้ว กรุณายกเลิกใบกำกับก่อนจึงจะส่งกลับฝ่ายขายได้");
        }
    }

    /** The bell for the issuer's send back: its own type, so its title does not say the warehouse returned it. */
    public static final String ISSUER_RETURNED_NOTICE = "DELIVERY_REQUEST_RETURNED_BY_ISSUER";

    /** The invoice issuer returns a forwarded round to sales, e.g. a wrong tax invoice name found after a void (spec
     * 0014): sales stays the only writer of the pick. Nothing is cleared. */
    @Transactional
    public RoundDto sendBackForwarded(long rid, DeliveryRequestDtos.IssuerReturnRequest request, UserPrincipal actor) {
        requireIssuer(actor);
        var round = lockedRound(rid);
        refuseIfInvoiced(round);
        requireForwarded(round);
        // As the warehouse's send back: goods recorded on the round must not become editable by sales.
        if (rounds.lines(rid).stream().anyMatch(l -> l.deliveredQty().signum() > 0)) {
            throw new ApiException(HttpStatus.CONFLICT, "คำขอนี้มีการบันทึกส่งของแล้ว ส่งกลับไม่ได้");
        }
        String reason = request == null || request.reason() == null ? "" : request.reason().trim();
        if (reason.isEmpty() || reason.length() > 300) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ระบุเหตุผลที่ส่งกลับ (ไม่เกิน 300 ตัวอักษร)");
        }
        TicketSummaryDto s = summary(round.ticketId());
        if (!rounds.returnForwarded(rid, actor.id(), reason)) {
            throw new ApiException(HttpStatus.CONFLICT, "เรื่องนี้ถูกดำเนินการแล้ว");
        }
        tickets.addEvent(s.id(), actor.id(), actor.name(), TicketEventKind.DELIVERY_REQUEST_RETURNED, null, null,
            "ฝ่ายบัญชีส่งกลับฝ่ายขาย คำขอส่งของ ครั้งที่ " + round.roundNo() + " · " + reason);
        Long requester = round.requestedById() != null ? round.requestedById() : Long.valueOf(s.createdById());
        if (requester != actor.id()) {
            notifications.notifyEmployeeAtLink(requester, ISSUER_RETURNED_NOTICE,
                displayCode(s) + " คำขอส่งของ ครั้งที่ " + round.roundNo() + " · ฝ่ายบัญชีส่งกลับ: " + reason,
                "/tickets/" + s.id() + "?tab=ship");
        }
        if (!holdsGrant(actor)) {
            // The warehouse manager sends it back: she reads the round as the warehouse does (no buyer tax id, branch or proofs).
            return toDto(rounds.findById(rid).orElseThrow(), s, false, true, false, VoidCtx.NONE, memoFor(actor));
        }
        return toDto(rounds.findById(rid).orElseThrow(), s, false, false, true, VoidCtx.NONE);
    }

    /** What the upload's checks and the PDF read produced, computed BEFORE any transaction or row lock. */
    public record PreparedInvoice(TaxInvoicePdfReader.Read read, TaxInvoiceBuyerReader.Buyer buyer) {}

    /** The grant check, the file checks and the bounded PDF read: no database transaction, no ticket lock held while an
     * untrusted file is parsed. A read that fails in any way is "nothing read", never an error. */
    public PreparedInvoice prepareTaxInvoice(MultipartFile file, UserPrincipal actor) {
        requireIssuer(actor);
        byte[] bytes = invoicePdfBytes(file);
        return new PreparedInvoice(TaxInvoicePdfReader.read(bytes), TaxInvoiceBuyerReader.read(bytes));
    }

    /** A replacement's checks and buyer read, before any transaction or row lock, like {@link #prepareTaxInvoice}. */
    public TaxInvoiceBuyerReader.Buyer prepareReplacement(long rid, MultipartFile file, UserPrincipal actor) {
        requireInvoiceCorrector(rid, actor);
        return TaxInvoiceBuyerReader.read(invoicePdfBytes(file));
    }

    /** Null unless the PDF names someone other than the round's buyer: a warning, never a refusal (spec 0014, AC-9). */
    private DeliveryRequestDtos.BuyerMismatch buyerMismatch(DeliveryRequestRepository.Row round, TicketSummaryDto s,
                                                            TaxInvoiceBuyerReader.Buyer pdf) {
        RoundBuyer buyer = roundBuyer(round, s, new Memo());
        return pdf.matches(buyer.name(), buyer.taxId()) ? null
            : new DeliveryRequestDtos.BuyerMismatch(pdf.name(), pdf.taxId(), buyer.name(), buyer.taxId());
    }

    private byte[] invoicePdfBytes(MultipartFile file) {
        if (file == null || file.isEmpty()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ไฟล์ว่างเปล่า");
        }
        if (file.getSize() > fileStorage.maxUploadBytes()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ไฟล์ใหญ่เกินไป (ขนาดสูงสุดที่รองรับคือ "
                + (fileStorage.maxUploadBytes() / (1024 * 1024)) + " MB)");
        }
        byte[] bytes;
        try {
            bytes = file.getBytes();
        } catch (java.io.IOException e) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "อ่านไฟล์ไม่ได้");
        }
        String name = file.getOriginalFilename() == null ? "" : file.getOriginalFilename().toLowerCase(Locale.ROOT);
        if (!name.endsWith(".pdf") || bytes.length < 5 || !"%PDF-".equals(new String(bytes, 0, 5, java.nio.charset.StandardCharsets.ISO_8859_1))) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ใบกำกับภาษีต้องเป็นไฟล์ PDF");
        }
        return bytes;
    }

    /** Convenience for callers with no controller in front: prepares, then attaches. */
    @Transactional
    public TaxInvoiceUpload attachTaxInvoice(long rid, MultipartFile file, UserPrincipal actor) {
        return attachTaxInvoice(rid, file, actor, prepareTaxInvoice(file, actor));
    }

    /** The invoice issuer attaches the issued tax invoice (an Express PDF) to a FORWARDED round and gets what the system
     * read from it to check. A re-upload replaces an earlier unconfirmed file (an event names who replaced whose file when
     * they differ). Nothing is recorded until {@link #confirmInvoice}. */
    @Transactional
    public TaxInvoiceUpload attachTaxInvoice(long rid, MultipartFile file, UserPrincipal actor, PreparedInvoice prepared) {
        return attachInvoice(rid, actor, prepared, (ticketId) -> fileStorage.store("tickets", ticketId, file, Set.of()));
    }

    /** A PDF Sales Support already attached to this round, read once before any transaction (spec 0028, slice 2). */
    public record PreparedAttachment(PreparedInvoice prepared, String fileName, byte[] bytes) {}

    /** Issuer-only checks, then the same PDF read as an upload, for a round file picked as the invoice. 404 when the file
     * is not one of this round's plain attachments, 409 when it is not a PDF or its bytes are gone. */
    public PreparedAttachment prepareTaxInvoiceFromAttachment(long rid, long attachmentId, UserPrincipal actor) {
        requireIssuer(actor);
        var file = attachments.findById(attachmentId).filter(a -> a.deliveryRequestId() != null && a.deliveryRequestId() == rid
            && AttachType.OTHER.equals(a.attachType())).orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "ไม่พบไฟล์ที่แนบมากับคำขอนี้"));
        byte[] bytes;
        try {
            bytes = fileStorage.readDiskBytes(attachments.findFilePathById(attachmentId));
        } catch (java.io.IOException | RuntimeException e) {
            throw new ApiException(HttpStatus.CONFLICT, "อ่านไฟล์ที่แนบมาไม่ได้ กรุณาแนบไฟล์ใหม่");
        }
        if (!"application/pdf".equalsIgnoreCase(file.mimeType()) || bytes.length < 5
            || !"%PDF-".equals(new String(bytes, 0, 5, java.nio.charset.StandardCharsets.ISO_8859_1))) {
            throw new ApiException(HttpStatus.CONFLICT, "ใบกำกับภาษีต้องเป็นไฟล์ PDF");
        }
        return new PreparedAttachment(new PreparedInvoice(TaxInvoicePdfReader.read(bytes), TaxInvoiceBuyerReader.read(bytes)),
            file.fileName(), bytes);
    }

    /** Same as {@link #attachTaxInvoice}, with a COPY of the picked attachment as the invoice file: the rep's row stays. */
    @Transactional
    public TaxInvoiceUpload attachTaxInvoiceFromAttachment(long rid, UserPrincipal actor, PreparedAttachment picked) {
        return attachInvoice(rid, actor, picked.prepared(), (ticketId) ->
            fileStorage.storeBytes("tickets", ticketId, picked.fileName(), "application/pdf", picked.bytes()));
    }

    private TaxInvoiceUpload attachInvoice(long rid, UserPrincipal actor, PreparedInvoice prepared,
                                           java.util.function.LongFunction<FileStorageService.StoredFile> store) {
        requireIssuer(actor);
        var round = lockedRound(rid);
        round = forwardForPlanner(round, actor);
        requireForwarded(round);
        TicketSummaryDto s = summary(round.ticketId());
        for (var old : rounds.invoiceFileOwners(rid)) {
            Number by = (Number) old.get("uploaded_by");
            if (by != null && by.longValue() != actor.id()) {
                tickets.addEvent(s.id(), actor.id(), actor.name(), TicketEventKind.TAX_INVOICE_FILE_REPLACED, null, null,
                    "คำขอส่งของ ครั้งที่ " + round.roundNo() + " · เปลี่ยนไฟล์ใบกำกับ " + old.get("file_name") + " ที่ "
                    + (old.get("uploader_name") == null ? "ผู้อื่น" : old.get("uploader_name")) + " แนบไว้");
            }
        }
        rounds.deleteInvoiceFiles(rid).forEach(fileStorage::deleteOnCommit);
        FileStorageService.StoredFile stored = store.apply(round.ticketId());
        fileStorage.deleteOnRollback(stored);
        var saved = attachments.save(round.ticketId(), null, stored.fileName(), stored.filePath(), "application/pdf",
            stored.fileSize(), AttachType.INVOICE, actor.id(), rid, "ISSUER");
        TaxInvoicePdfReader.Read read = prepared.read();
        return new TaxInvoiceUpload(saved.id(), new InvoiceRead(read.invoiceNumber(), read.invoiceDate(), read.total()),
            read.readOk(), read.totalWeak(), buyerMismatch(round, s, prepared.buyer()));
    }

    /**
     * Swaps the PDF of an already confirmed invoice (a wrong file was attached). Only the file changes: number, date,
     * amount, receipt and round status stay, so none of the void rules apply (a wrong number or amount still needs a void).
     * Same people as the void. {@code replaces} is the file the caller was looking at, so a stale screen cannot overwrite.
     */
    @Transactional
    public DeliveryRequestDtos.ReplacedInvoiceFile replaceInvoiceFile(long rid, MultipartFile file, long replaces, String reason, UserPrincipal actor) {
        return replaceInvoiceFile(rid, file, replaces, reason, actor, prepareReplacement(rid, file, actor));
    }

    @Transactional
    public DeliveryRequestDtos.ReplacedInvoiceFile replaceInvoiceFile(long rid, MultipartFile file, long replaces, String reasonText,
                                                                      UserPrincipal actor, TaxInvoiceBuyerReader.Buyer pdfBuyer) {
        boolean holder = requireInvoiceCorrector(rid, actor);
        String reason = requiredReason(reasonText, "ระบุเหตุผลที่เปลี่ยนไฟล์ใบกำกับ");
        var round = lockedRound(rid);
        if (!DeliveryRequestDtos.INVOICED.equals(round.status())) {
            throw new ApiException(HttpStatus.CONFLICT, "คำขอนี้ไม่ได้อยู่ในสถานะออกใบกำกับแล้ว");
        }
        if (!rounds.invoiceFileId(rid).equals(java.util.Optional.of(replaces))) {
            throw new ApiException(HttpStatus.CONFLICT, "ไฟล์ใบกำกับถูกเปลี่ยนไปแล้ว กรุณาโหลดหน้าใหม่แล้วตรวจอีกครั้ง");
        }
        TicketSummaryDto s = summary(round.ticketId());
        String oldName = String.valueOf(rounds.invoiceFileOwners(rid).get(0).get("file_name"));
        FileStorageService.StoredFile stored = fileStorage.store("tickets", round.ticketId(), file, Set.of());
        fileStorage.deleteOnRollback(stored);
        var saved = attachments.save(round.ticketId(), null, stored.fileName(), stored.filePath(), "application/pdf",
            stored.fileSize(), AttachType.INVOICE, actor.id(), rid, "ISSUER");
        // ponytail: the old bytes stay on disk (only the row goes), so a wrong swap can still be recovered by hand.
        rounds.useInvoiceFile(rid, saved.id());
        tickets.addEvent(s.id(), actor.id(), actor.name(), TicketEventKind.TAX_INVOICE_FILE_REPLACED, null, null,
            "คำขอส่งของ ครั้งที่ " + round.roundNo() + " · เปลี่ยนไฟล์ใบกำกับ " + round.invoiceNumber() + " หลังยืนยันแล้ว จาก "
            + oldName + " เป็น " + stored.fileName() + " · เลขที่และยอดคงเดิม");
        recordDocCorrection(s, round, reason, "เปลี่ยนไฟล์ใบกำกับ " + round.invoiceNumber(), actor);
        // The confirm's notice type again (a new type needs a migration): someone may be holding the wrong file.
        notifyInvoiced(s, round, TicketEventKind.TAX_INVOICE_CONFIRMED, displayCode(s) + " คำขอส่งของ ครั้งที่ " + round.roundNo()
            + " · เปลี่ยนไฟล์ใบกำกับ " + round.invoiceNumber() + " แล้ว กรุณาเปิดไฟล์ใหม่", actor);
        return new DeliveryRequestDtos.ReplacedInvoiceFile(
            toDto(rounds.findById(rid).orElseThrow(), s, false, false, holder, voidCtx(s.id(), true)),
            buyerMismatch(round, s, pdfBuyer));
    }

    /** Reads a PDF meant for a confirmed invoice that has no file and compares it with the record. Writes nothing. */
    public DeliveryRequestDtos.CheckedInvoiceFile checkInvoiceFile(long rid, MultipartFile file, UserPrincipal actor) {
        requireInvoiceCorrector(rid, actor);
        byte[] bytes = invoicePdfBytes(file);
        var round = rounds.findById(rid).orElseThrow();
        requireInvoicedWithoutFile(round);
        TaxInvoicePdfReader.Read read = TaxInvoicePdfReader.read(bytes);
        BigDecimal total = read.totalWeak() ? null : read.total(); // a guessed total is not worth a warning
        TicketSummaryDto s = summary(round.ticketId());
        // The PDF may print an order number too: it is the wrong file only when the invoice's own number is nowhere on it.
        String own = read.numbers().stream().filter(n -> numberKey(n).equals(numberKey(round.invoiceNumber()))).findFirst().orElse(null);
        String number = own != null ? own : read.numbers().stream().filter(n -> n.startsWith("IV")).findFirst().orElse(null);
        TaxInvoiceBuyerReader.Buyer pdfBuyer = TaxInvoiceBuyerReader.read(bytes);
        RoundBuyer buyer = roundBuyer(round, s, new Memo());
        var mismatch = buyerMismatch(round, s, pdfBuyer);
        return new DeliveryRequestDtos.CheckedInvoiceFile(
            new InvoiceRead(number, read.invoiceDate(), total),
            own == null && number != null,
            read.invoiceDate() != null && round.invoiceDate() != null && !read.invoiceDate().equals(round.invoiceDate()),
            total != null && round.invoiceTotal() != null && total.compareTo(round.invoiceTotal()) != 0,
            mismatch == null && pdfBuyer.comparableTo(buyer.name(), buyer.taxId()) ? buyer.name() : null, mismatch);
    }

    /**
     * Gives a confirmed invoice with no file its PDF (the invoices imported from the 2569 register). Only the file is
     * added: number, date, amount and round status stay, so it needs no reason and sends no notice. Same people as
     * {@link #replaceInvoiceFile}, which is the way to change a file that is already there.
     */
    @Transactional
    public RoundDto attachInvoiceFile(long rid, MultipartFile file, UserPrincipal actor, DeliveryRequestDtos.CheckedInvoiceFile checked) {
        boolean holder = requireInvoiceCorrector(rid, actor);
        var round = lockedRound(rid);
        requireInvoicedWithoutFile(round);
        if (checked.numberMismatch()) {
            throw new ApiException(HttpStatus.CONFLICT, "ไฟล์นี้เป็นใบกำกับ " + checked.read().invoiceNumber() + " ไม่ใช่ "
                + round.invoiceNumber() + " เลือกไฟล์ที่ตรงกับใบกำกับนี้");
        }
        TicketSummaryDto s = summary(round.ticketId());
        FileStorageService.StoredFile stored = fileStorage.store("tickets", round.ticketId(), file, Set.of());
        fileStorage.deleteOnRollback(stored);
        var saved = attachments.save(round.ticketId(), null, stored.fileName(), stored.filePath(), "application/pdf",
            stored.fileSize(), AttachType.INVOICE, actor.id(), rid, "ISSUER");
        rounds.useInvoiceFile(rid, saved.id());
        tickets.addEvent(s.id(), actor.id(), actor.name(), TicketEventKind.TAX_INVOICE_FILE_REPLACED, null, null,
            "คำขอส่งของ ครั้งที่ " + round.roundNo() + " · แนบไฟล์ใบกำกับ " + round.invoiceNumber() + " · " + stored.fileName());
        return toDto(rounds.findById(rid).orElseThrow(), s, false, false, holder, voidCtx(s.id(), true));
    }

    private void requireInvoicedWithoutFile(DeliveryRequestRepository.Row round) {
        if (!DeliveryRequestDtos.INVOICED.equals(round.status())) {
            throw new ApiException(HttpStatus.CONFLICT, "คำขอนี้ไม่ได้อยู่ในสถานะออกใบกำกับแล้ว");
        }
        if (rounds.invoiceFileId(round.id()).isPresent()) {
            throw new ApiException(HttpStatus.CONFLICT, "ใบกำกับนี้มีไฟล์แล้ว กรุณาโหลดหน้าใหม่ ถ้าต้องการเปลี่ยน ให้ใช้ เปลี่ยนไฟล์ใบกำกับ");
        }
    }

    /** An invoice number as compared, without spaces and dashes: IV6901-001 and iv6901001 are the same number (as
     * {@link DeliveryRequestRepository#invoiceNumberHolder}). */
    private static String numberKey(String number) {
        return number == null ? "" : number.replaceAll("[\\s-]", "").toUpperCase(Locale.ROOT);
    }

    /** Who may correct a confirmed invoice: an issuer-grant holder, or account inside its scope. Returns "is a holder". */
    private boolean requireInvoiceCorrector(long rid, UserPrincipal actor) {
        requireNotImport(actor);
        var peek = rounds.findById(rid).orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "ไม่พบคำขอส่งของที่ขอ"));
        boolean holder = holdsGrant(actor);
        boolean account = "account".equals(actor.role()) && tickets.isInAccountScope(peek.ticketId());
        if (!holder && !account) {
            throw new ApiException(HttpStatus.FORBIDDEN, FORBIDDEN);
        }
        return holder;
    }

    /**
     * The issuer confirms the three values (read, or typed) and the round becomes INVOICED. A confirm NEVER records money
     * (owner ruling 2026-12-05: Sales Support issues documents, only account confirms money). When the issuer picked PAID
     * and attached payment proof since the latest forward, the proof goes to account as a waiting payment slip (spec 0006)
     * for the invoice total, capped at what is still unpaid. The invoices of an order together may not exceed what the
     * order is worth (400 naming what is left).
     */
    @Transactional
    public RoundDto confirmInvoice(long rid, ConfirmInvoiceRequest request, UserPrincipal actor) {
        requireIssuer(actor);
        var round = lockedRound(rid);
        round = forwardForPlanner(round, actor);
        requireForwarded(round);
        TicketSummaryDto s = summary(round.ticketId());
        String number = request == null || request.invoiceNumber() == null ? "" : request.invoiceNumber().trim();
        if (number.isEmpty() || number.length() > 60) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ระบุเลขที่ใบกำกับ (ไม่เกิน 60 ตัวอักษร)");
        }
        java.time.LocalDate today = java.time.LocalDate.now(java.time.ZoneId.of("Asia/Bangkok"));
        if (request.invoiceDate() == null || request.invoiceDate().isAfter(today)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "วันที่ใบกำกับต้องไม่เป็นวันในอนาคต");
        }
        BigDecimal total = validInvoiceTotal(request.total());
        // Only a file attached since the round's latest forward: one attached before a send back carries the old pick.
        Long fileId = rounds.invoiceFileIdSinceForward(rid)
            .orElseThrow(() -> new ApiException(HttpStatus.CONFLICT, "แนบไฟล์ใบกำกับภาษีก่อนยืนยัน"));
        if (!DealLifecycle.ACTIVE.equals(s.lifecycle())) {
            throw new ApiException(HttpStatus.CONFLICT, "งานนี้ไม่ได้เปิดอยู่ จึงยืนยันใบกำกับไม่ได้");
        }
        var holder = rounds.invoiceNumberHolder(number);
        if (holder.isPresent()) {
            throw new ApiException(HttpStatus.CONFLICT, "เลขที่ใบกำกับ " + number + " ถูกยืนยันไว้ในงาน " + holder.get() + " แล้ว กรุณาตรวจเลขที่ใบกำกับ");
        }
        String paymentState = request.paymentState() == null || request.paymentState().isBlank() ? null : request.paymentState().trim();
        if (paymentState != null && !DeliveryRequestDtos.PAYMENT_STATES.contains(paymentState)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "สถานะการชำระเงินไม่ถูกต้อง");
        }
        requireWithinOrderValue(s.id(), rounds.invoicedTotal(s.id()).add(total), actor);
        boolean marked;
        try {
            marked = rounds.markInvoiced(rid, actor.id(), number, request.invoiceDate(), total, BigDecimal.ZERO, null, fileId, null, paymentState);
        } catch (org.springframework.dao.DataIntegrityViolationException e) {
            if (!isInvoiceNumberViolation(e)) {
                throw e;
            }
            throw new ApiException(HttpStatus.CONFLICT, "เลขที่ใบกำกับ " + number + " ถูกยืนยันไว้ในคำขออื่นแล้ว");
        }
        if (!marked) {
            throw new ApiException(HttpStatus.CONFLICT, "เรื่องนี้ถูกดำเนินการแล้ว");
        }
        RoundBuyer buyer = roundBuyer(round, s, new Memo()); // still FORWARDED here: the pick, else the derived buyer
        RoundBuyer copy = buyer.name() != null ? buyer : new RoundBuyer(s.customerName(), null, null, null, true);
        rounds.freezeInvoiceCustomer(rid, copy.name(), copy.taxId(), copy.branch(), copy.address());
        if (round.invoiceCustomerId() == null) {
            // no pick (sent before spec 0014): record the buyer just frozen as the pick, so a later round is
            // still offered it as the previous round's name (owner ruling on PR #1473)
            // the same customer quotationBuyer froze: a chosen เรียน first, then the quotation's party (PR #1473 review)
            Long derived = copy.fromDeal() ? s.customerId()
                : depositNotices.quotationBuyerCustomerId(s, round.quotationNumber());
            if (derived != null) {
                Long party = copy.fromDeal() ? null
                    : depositNotices.quotationPartyCustomerId(s.id(), round.quotationNumber()).orElse(null);
                String source = copy.fromDeal() ? "DEAL" : derived.equals(party) ? "QUOTATION" : "DEPOSIT_NOTICE";
                rounds.setInvoiceCustomer(rid, derived, source);
            }
        }
        String slipText = "";
        if ("PAID".equals(paymentState)) {
            slipText = switch (sendProofToAccount(rid, s, number, request.invoiceDate(), total, actor)) {
                case SENT -> " · ส่งสลิปให้ฝ่ายบัญชีแล้ว";
                case ALREADY_WAITING -> " · ฝ่ายบัญชีมีสลิปรอยืนยันอยู่แล้ว";
                case NONE -> "";
            };
        }
        String money = "ใบกำกับ " + number + " ฿" + baht(total) + slipText;
        tickets.addEvent(s.id(), actor.id(), actor.name(), TicketEventKind.TAX_INVOICE_CONFIRMED, null, null, money);
        // Feedback #125: the mail subject names the invoice, customer and sales owner, so notices do not look alike or
        // thread together in a mail app; the body lists what to ship.
        notifyInvoiced(s, round, TicketEventKind.TAX_INVOICE_CONFIRMED, invoicedTitle(s, number, copy.name()),
            invoicedMessage(s, round, number, copy.name()), actor, WarehouseStaff.managerRecipientIds(employees));
        // The manager hears once, with her own wording and link, and also when she issued it herself.
        var issued = rounds.findById(round.id()).orElse(round);
        boolean pickup = isPickup(issued);
        // Recorded in full before the invoice: nothing is left to ship, so the alert only says the invoice is out.
        boolean allDelivered = !rounds.lines(issued.id()).isEmpty() && !workLeft(issued.id(), issued);
        boolean awaitingCheck = issued.invoicedOutside() && issued.warehouseCheckedAt() == null;
        String issuedTitle = awaitingCheck ? "ออกใบกำกับแล้ว · รอคลังตรวจเอกสาร"
            : allDelivered ? "ออกใบกำกับแล้ว · ส่งสินค้าครบแล้ว"
            : pickup ? "ส่งของได้ · รอลูกค้ามารับ" : "ส่งของได้ · รอจัดรอบรถ";
        notifications.notifyWarehouseAlert(WarehouseStaff.managerRecipientIds(employees), TicketEventKind.TAX_INVOICE_CONFIRMED,
            issuedTitle, issuedTitle + " · " + number,
            alertBody("ออกใบกำกับภาษี " + number + (awaitingCheck ? " แล้ว รอคลังตรวจเอกสาร"
                : allDelivered ? " แล้ว ส่งสินค้าครบแล้ว" : " แล้ว ส่งของได้"), s, issued,
                awaitingCheck ? "ตรวจเอกสาร" : allDelivered || pickup ? null : "จัดรอบรถ"),
            managerAlertLink(number), false);
        if (!holdsGrant(actor)) {
            // The warehouse manager issued it: she reads the round as the warehouse does, with no money views.
            return toDto(rounds.findById(rid).orElseThrow(), s, false, true, false, VoidCtx.NONE, memoFor(actor));
        }
        return toDto(rounds.findById(rid).orElseThrow(), s, false, false, true, voidCtx(s.id(), true));
    }

    /** A tax invoice's grand total. 0.00 is real: a round the deposit covers in full prints it, and then nothing is collected. */
    private static BigDecimal validInvoiceTotal(BigDecimal total) {
        if (total == null || total.signum() < 0 || total.scale() > 2 && total.stripTrailingZeros().scale() > 2
            || total.compareTo(new BigDecimal("999999999999")) > 0) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ยอดรวมใบกำกับต้องไม่ติดลบ และไม่เกิน 2 ตำแหน่งทศนิยม");
        }
        return total.setScale(2, java.math.RoundingMode.UNNECESSARY);
    }

    /** The order's invoices together may not exceed what it is worth ({@code invoicedAfter}: their sum once this write is in). */
    private void requireWithinOrderValue(long ticketId, BigDecimal invoicedAfter, UserPrincipal actor) {
        // ฿1.00 over is allowed: Express rounds VAT per line, so an invoice can sit a satang or two above the quotation.
        BigDecimal ordered = tickets.orderValueBeforeCredits(ticketId);
        if (ordered.signum() > 0 && invoicedAfter.compareTo(ordered.add(INVOICE_ROUNDING_TOLERANCE)) > 0) {
            // The amount left is a money figure: only the invoice issuers see it. The warehouse manager is told what to do instead.
            throw new ApiException(HttpStatus.BAD_REQUEST, holdsGrant(actor)
                ? "ยอดใบกำกับรวมของออเดอร์นี้เกินมูลค่างาน ออกใบกำกับได้อีกไม่เกิน ฿" + baht(invoiceable(ticketId))
                : "ยอดใบกำกับรวมของออเดอร์นี้เกินมูลค่างาน กรุณาตรวจยอดกับใบกำกับ หรือติดต่อผู้ออกใบกำกับภาษี");
        }
    }

    /**
     * Request #141: a request still SENT is checked and issued in one step by the warehouse manager. This does the forward the
     * check would have done (no bell to the other issuers: she is the one issuing), then the issue goes on as for a FORWARDED round.
     * For anyone else the round is returned as it is, and {@link #requireForwarded} refuses a SENT one.
     */
    private DeliveryRequestRepository.Row forwardForPlanner(DeliveryRequestRepository.Row round, UserPrincipal actor) {
        if (DeliveryRequestDtos.SENT.equals(round.status()) && WarehouseStaff.isPlanner(actor, employees)) {
            TicketSummaryDto s = summary(round.ticketId());
            if (rounds.markForwarded(round.id(), actor.id(), null)) {
                tickets.addEvent(s.id(), actor.id(), actor.name(), TicketEventKind.DELIVERY_REQUEST_FORWARDED, null, null,
                    "ตรวจเอกสารและออกใบกำกับ คำขอส่งของ ครั้งที่ " + round.roundNo());
            }
            return rounds.findById(round.id()).orElseThrow();
        }
        return round;
    }

    private enum SlipOutcome { SENT, ALREADY_WAITING, NONE }

    /** The round's newest payment proof of this forward becomes a waiting slip, unless a slip already waits for account or nothing is owed. */
    private SlipOutcome sendProofToAccount(long rid, TicketSummaryDto s, String number, java.time.LocalDate date, BigDecimal total,
                                           UserPrincipal actor) {
        Long proof = rounds.paymentProofIdSinceForward(rid).orElse(null);
        if (proof == null) {
            return SlipOutcome.NONE;
        }
        if (paymentSlips.hasPending(s.id())) {
            return SlipOutcome.ALREADY_WAITING;
        }
        BigDecimal amount = total.min(tickets.payableAmount(s.id()).subtract(tickets.sumPaid(s.id())));
        if (amount.signum() <= 0) {
            return SlipOutcome.NONE;
        }
        paymentSlips.submitFromInvoice(s.id(), proof, amount, date, PaymentSlipService.invoiceNote(number), number, actor);
        return SlipOutcome.SENT;
    }

    /**
     * Cancels a confirmed tax invoice before any delivery rests on it: one transaction under the ticket lock removes the
     * TAX_INVOICE receipt this confirm created (and only that row), clears the round's invoice data and returns it to
     * FORWARDED so the file can be replaced. For an issuer-grant holder or the account role (inside its scope); a reason is
     * required; the people told at confirm are told again.
     */
    @Transactional
    public RoundDto voidInvoice(long rid, DeliveryRequestDtos.VoidInvoiceRequest request, UserPrincipal actor) {
        boolean holder = requireInvoiceCorrector(rid, actor);
        var round = lockedRound(rid);
        if (!DeliveryRequestDtos.INVOICED.equals(round.status())) {
            throw new ApiException(HttpStatus.CONFLICT, "คำขอนี้ไม่ได้อยู่ในสถานะออกใบกำกับแล้ว");
        }
        String reason = requiredReason(request == null ? null : request.reason(), "ระบุเหตุผลที่ยกเลิกใบกำกับ");
        TicketSummaryDto s = summary(round.ticketId());
        String blocked = voidCtx(s.id(), true).blocked(round);
        if (blocked != null) {
            throw new ApiException(HttpStatus.CONFLICT, blocked);
        }
        RoundBuyer buyer = roundBuyer(round, s, new Memo());
        rounds.saveInvoiceVoid(round, buyer.name(), buyer.taxId(), buyer.branch(), reason, actor.id()); // before the slip is withdrawn and the invoice columns are cleared
        paymentSlips.withdrawForVoidedInvoice(s.id(), round.invoiceNumber(), actor);
        Long receiptId = round.receiptId();
        String expectedDeltas = rounds.expectedDeltasJson(rid);
        if (!rounds.clearInvoice(rid)) {
            throw new ApiException(HttpStatus.CONFLICT, "เรื่องนี้ถูกดำเนินการแล้ว");
        }
        rounds.deletePaymentProofs(rid).forEach(fileStorage::deleteOnCommit);
        String steppedBack = null;
        if (receiptId != null) {
            steppedBack = ticketService.removeTaxInvoiceReceipt(s.id(), receiptId, expectedDeltas);
        }
        String what = "ใบกำกับ " + round.invoiceNumber() + " ฿" + baht(round.invoiceTotal())
            + " · ลบรายการรับเงิน ฿" + baht(round.recordedAmount() == null ? BigDecimal.ZERO : round.recordedAmount());
        tickets.addEvent(s.id(), actor.id(), actor.name(), TicketEventKind.TAX_INVOICE_VOIDED, null, null,
            "คำขอส่งของ ครั้งที่ " + round.roundNo() + " · ยกเลิก" + what + " · เหตุผล: " + reason
            + (steppedBack == null ? "" : " · สถานะการชำระเงินย้อนกลับเป็น " + PAYMENT_LABEL.getOrDefault(steppedBack, steppedBack))
            + " · ขั้นของงานคงไว้ตามเดิม ไม่ย้อนกลับ");
        recordDocCorrection(s, round, reason, "ยกเลิกใบกำกับ " + round.invoiceNumber(), actor);
        notifyInvoiced(s, round, TicketEventKind.TAX_INVOICE_VOIDED, displayCode(s) + " คำขอส่งของ ครั้งที่ " + round.roundNo()
            + " · ยกเลิกใบกำกับ " + round.invoiceNumber() + " แล้ว รอออกใบกำกับใหม่ · " + reason, actor);
        return toDto(rounds.findById(rid).orElseThrow(), s, false, false, holder, voidCtx(s.id(), true));
    }

    /**
     * Corrects a mistyped total on a confirmed invoice, without a void (the invoice was not cancelled). Same people as the
     * void. Only the total changes, and the invoice's WAITING slip follows it (a confirmed one is never touched). A delivery
     * resting on the invoice does not block this. A legacy round that recorded money still needs the void.
     */
    @Transactional
    public RoundDto editInvoiceTotal(long rid, DeliveryRequestDtos.InvoiceTotalRequest request, UserPrincipal actor) {
        boolean holder = requireInvoiceCorrector(rid, actor);
        var round = lockedRound(rid);
        if (!DeliveryRequestDtos.INVOICED.equals(round.status())) {
            throw new ApiException(HttpStatus.CONFLICT, "คำขอนี้ไม่ได้อยู่ในสถานะออกใบกำกับแล้ว");
        }
        TicketSummaryDto s = summary(round.ticketId());
        if (!DealLifecycle.ACTIVE.equals(s.lifecycle())) {
            throw new ApiException(HttpStatus.CONFLICT, "งานนี้ไม่ได้เปิดอยู่ จึงแก้ยอดใบกำกับไม่ได้");
        }
        BigDecimal total = validInvoiceTotal(request == null ? null : request.total());
        String reason = request.reason() == null ? "" : request.reason().trim();
        if (reason.isEmpty() || reason.length() > 500) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ระบุเหตุผล (ไม่เกิน 500 ตัวอักษร)");
        }
        BigDecimal old = round.invoiceTotal() == null ? BigDecimal.ZERO : round.invoiceTotal();
        if (round.invoiceTotal() == null || total.compareTo(old) != 0) {
            if (recordedMoney(round)) {
                throw new ApiException(HttpStatus.CONFLICT, "ใบกำกับนี้บันทึกรับเงินแล้ว แก้ยอดไม่ได้ ใช้ยกเลิกใบกำกับแทน");
            }
            requireWithinOrderValue(s.id(), rounds.invoicedTotal(s.id()).subtract(old).add(total), actor);
            if (!rounds.setInvoiceTotal(rid, total)) {
                throw new ApiException(HttpStatus.CONFLICT, "เรื่องนี้ถูกดำเนินการแล้ว");
            }
            paymentSlips.followInvoiceTotal(s.id(), round.invoiceNumber(),
                total.min(tickets.payableAmount(s.id()).subtract(tickets.sumPaid(s.id()))), actor);
            tickets.addEvent(s.id(), actor.id(), actor.name(), TicketEventKind.TAX_INVOICE_CONFIRMED, null, null,
                "แก้ยอดใบกำกับ " + round.invoiceNumber() + " จาก " + baht(old) + " เป็น " + baht(total) + " บาท · " + reason);
            recordDocCorrection(s, round, reason, "แก้ยอดใบกำกับ " + round.invoiceNumber(), actor);
            audit.record(actor, "INVOICE_TOTAL_EDITED", "delivery_request", rid, Map.of("total", old), Map.of("total", total));
        }
        return toDto(rounds.findById(rid).orElseThrow(), s, false, false, holder, voidCtx(s.id(), true));
    }

    /** A round from before the portal stopped recording money at confirm: its total is tied to a receipt. */
    private static boolean recordedMoney(DeliveryRequestRepository.Row r) {
        return r.receiptId() != null || r.recordedAmount() != null && r.recordedAmount().signum() > 0;
    }

    private static String baht(BigDecimal v) {
        return String.format(Locale.US, "%,.2f", v);
    }

    /** hr.notification.title is VARCHAR(200). */
    private static String invoicedTitle(TicketSummaryDto s, String number, String customer) {
        String title = "ส่งของได้ · " + number + " · ลูกค้า: " + customer + " · ฝ่ายขาย: คุณ" + s.createdByName();
        return title.length() <= 200 ? title : title.substring(0, 199) + "…";
    }

    /** No prices: the warehouse reads this. */
    private String invoicedMessage(TicketSummaryDto s, DeliveryRequestRepository.Row round, String number, String customer) {
        StringBuilder text = new StringBuilder("ออกใบกำกับ " + number + " แล้ว ส่งของได้\nลูกค้า: " + customer);
        if (s.projectName() != null && !s.projectName().isBlank()) {
            text.append("\nโครงการ: ").append(s.projectName());
        }
        text.append("\nฝ่ายขาย: คุณ").append(s.createdByName())
            .append("\nงาน: ").append(displayCode(s)).append(" คำขอส่งของ ครั้งที่ ").append(round.roundNo())
            .append("\n\nรายการสินค้าในคำขอนี้:");
        List<LineDto> lines = rounds.lines(round.id());
        for (int i = 0; i < Math.min(lines.size(), NOTICE_ITEMS); i++) {
            LineDto l = lines.get(i);
            text.append('\n').append(i + 1).append(". ").append(l.description().replaceAll("\\s+", " ").trim())
                .append(" · ").append(l.coveredQty().stripTrailingZeros().toPlainString())
                .append(l.unit() == null ? "" : " " + l.unit());
        }
        if (lines.size() > NOTICE_ITEMS) {
            text.append("\nและอีก ").append(lines.size() - NOTICE_ITEMS).append(" รายการ (ดูในระบบ)");
        }
        return text.toString();
    }

    private static final int NOTICE_ITEMS = 10;

    private static final String NEW_JOB_CHECK_TITLE = "งานใหม่ในคิวรอส่ง · รอตรวจเอกสาร";

    /** The warehouse manager's alert opens the job on the ส่งของออก list, filtered to it (the row leads on to the ticket). */
    private static String managerAlertLink(String filter) {
        return "/fulfilment?leg=out&q=" + java.net.URLEncoder.encode(filter, java.nio.charset.StandardCharsets.UTF_8);
    }

    private static boolean isPickup(DeliveryRequestRepository.Row r) {
        return r.customerPickup() || (r.shipStatus() != null && r.shipStatus().startsWith("PICKUP_"));
    }

    /**
     * The manager's alert text (bell and mail): the lead, then customer, job, wanted date, the place or the pickup way, contact and
     * sales owner, the item lines when there are any, and what to do next ({@code todo} null leaves it out). No prices.
     */
    private String alertBody(String lead, TicketSummaryDto s, DeliveryRequestRepository.Row round, String todo) {
        StringBuilder text = new StringBuilder(lead).append("\n\nลูกค้า: ").append(buyerName(round, s))
            .append("\nงาน: ").append(displayCode(s)).append(" คำขอส่งของ ครั้งที่ ").append(round.roundNo());
        if (round.requestedDate() != null) {
            text.append("\nวันที่ต้องการ: ").append(th.co.glr.hr.common.ThaiText.date(round.requestedDate()));
        }
        if (isPickup(round)) {
            text.append("\nการรับสินค้า: ").append("PICKUP_WAREHOUSE".equals(round.shipStatus()) ? "รับเองที่โกดัง"
                : "PICKUP_SHOWROOM".equals(round.shipStatus()) ? "รับเองที่โชว์รูม" : "ลูกค้ามารับเอง");
        } else if (round.deliveryAddress() != null && !round.deliveryAddress().isBlank()) {
            text.append("\nสถานที่ส่ง: ").append(round.deliveryAddress().replaceAll("\\s+", " ").trim());
        }
        if (!round.deliveryContacts().isEmpty()) {
            var c = round.deliveryContacts().get(0);
            text.append("\nผู้ติดต่อ: ").append(c.name() == null ? "" : c.name()).append(c.phone() == null ? "" : " " + c.phone());
        }
        text.append("\nฝ่ายขาย: คุณ").append(s.createdByName());
        List<LineDto> lines = rounds.lines(round.id());
        if (!lines.isEmpty()) {
            text.append("\n\nรายการสินค้า:");
            for (int i = 0; i < Math.min(lines.size(), NOTICE_ITEMS); i++) {
                LineDto l = lines.get(i);
                text.append('\n').append(i + 1).append(". ").append(l.description().replaceAll("\\s+", " ").trim())
                    .append(" · ").append(l.coveredQty().stripTrailingZeros().toPlainString())
                    .append(l.unit() == null ? "" : " " + l.unit());
            }
            if (lines.size() > NOTICE_ITEMS) {
                text.append("\nและอีก ").append(lines.size() - NOTICE_ITEMS).append(" รายการ (ดูในระบบ)");
            }
        }
        if (todo != null) {
            text.append("\n\nสิ่งที่ต้องทำต่อ: ").append(todo);
        }
        return text.toString();
    }

    /** Warehouse (can deliver now), the people who asked (owner, keyer, sender), then account and sales manager (view only). */
    private void notifyInvoiced(TicketSummaryDto s, DeliveryRequestRepository.Row round, String type, String message,
                                UserPrincipal actor) {
        notifyInvoiced(s, round, type, null, message, actor);
    }

    /** {@code title}: null keeps the type's fixed title. The role fan-out (account, sales manager) always uses it. */
    private void notifyInvoiced(TicketSummaryDto s, DeliveryRequestRepository.Row round, String type, String title,
                                String message, UserPrincipal actor) {
        notifyInvoiced(s, round, type, title, message, actor, List.of());
    }

    /** {@code leaveOut}: people who get their own message for this event instead (the warehouse manager), so nobody hears twice. */
    private void notifyInvoiced(TicketSummaryDto s, DeliveryRequestRepository.Row round, String type, String title,
                                String message, UserPrincipal actor, java.util.Collection<Long> leaveOut) {
        String link = "/tickets/" + s.id() + "?tab=ship";
        java.util.Set<Long> direct = new java.util.LinkedHashSet<>(WarehouseStaff.recipientIds(employees));
        direct.add(s.createdById());
        if (s.keyedById() != null) {
            direct.add(s.keyedById());
        }
        if (round.requestedById() != null) {
            direct.add(round.requestedById());
        }
        direct.remove(actor.id());
        direct.removeAll(leaveOut);
        direct.forEach(id -> {
            if (title == null) {
                notifications.notifyEmployeeAtLink(id, type, message, link);
            } else {
                notifications.notifyEmployeeAtLinkTitled(id, type, title, message, link);
            }
        });
        long[] skip = java.util.stream.LongStream.concat(java.util.stream.LongStream.of(actor.id()),
            java.util.stream.Stream.concat(direct.stream(), leaveOut.stream()).mapToLong(Long::longValue)).toArray();
        for (String role : List.of("account", "sales_manager")) {
            notifications.notifyByRoleAtLink(role, type, message, link, skip);
        }
    }

    /** Who reads the ใบกำกับภาษี page (spec 0030): the grant holder acts on it; account (inside its list scope) and every warehouse
     * person only read it, amounts included. */
    private enum InvoiceReader { HOLDER, ACCOUNT, WAREHOUSE }

    private InvoiceReader requireInvoiceReader(UserPrincipal actor) {
        requireNotImport(actor);
        if (holdsGrant(actor)) {
            return InvoiceReader.HOLDER;
        }
        if ("account".equals(actor.role())) {
            return InvoiceReader.ACCOUNT;
        }
        if (WarehouseStaff.is(actor)) {
            return InvoiceReader.WAREHOUSE;
        }
        throw new ApiException(HttpStatus.FORBIDDEN, FORBIDDEN);
    }

    private static final int INVOICE_PAGE = 50;

    /** One waiting round with what its row shows, before the money is worked out. */
    private record QueueRow(DeliveryRequestRepository.Row round, TicketSummaryDto s, RoundBuyer buyer, DeliveryRequestRepository.RowFacts facts) {}

    /** The waiting rounds the reader may see that match the search and the rep. The buyer is worked out per round, so the search
     * runs here, over the same words the row shows; the list and its count both come from this. */
    private List<QueueRow> queueRows(String q, Long repId, InvoiceReader reader) {
        var list = rounds.awaitingInvoice(reader == InvoiceReader.ACCOUNT);
        Map<Long, TicketSummaryDto> summaries = summariesOf(list);
        var facts = rounds.rowFacts(list.stream().map(DeliveryRequestRepository.Row::id).toList());
        String needle = q == null ? "" : q.trim().toLowerCase(Locale.ROOT);
        Map<Long, Memo> memos = new java.util.HashMap<>();
        return list.stream()
            .filter(r -> repId == null || facts.get(r.id()).isRep(repId))
            .map(r -> {
                TicketSummaryDto s = summaries.get(r.ticketId());
                return new QueueRow(r, s, roundBuyer(r, s, memos.computeIfAbsent(r.ticketId(), t -> new Memo())), facts.get(r.id()));
            })
            .filter(row -> needle.isEmpty() || java.util.stream.Stream.of(displayCode(row.s()), row.round().quotationNumber(),
                    row.facts().irAll(), row.buyer().name(), row.s().customerName(), row.s().projectName(), row.facts().repName(), row.facts().keyedByName())
                .anyMatch(v -> v != null && v.toLowerCase(Locale.ROOT).contains(needle)))
            .toList();
    }

    private Map<Long, TicketSummaryDto> summariesOf(List<DeliveryRequestRepository.Row> list) {
        return tickets.findSummariesByIds(list.stream().map(DeliveryRequestRepository.Row::ticketId).collect(java.util.stream.Collectors.toSet()))
            .stream().collect(java.util.stream.Collectors.toMap(TicketSummaryDto::id, x -> x));
    }

    /** The rounds waiting for a tax invoice, soonest first (รอออกใบกำกับ). */
    public List<DeliveryRequestDtos.InvoiceQueueItem> invoiceQueue(String q, Long repId, UserPrincipal actor) {
        InvoiceReader reader = requireInvoiceReader(actor);
        return queueRows(q, repId, reader).stream().map(row -> {
            var r = row.round();
            TicketSummaryDto s = row.s();
            var f = row.facts();
            var expected = values == null ? null : values.expected(r.ticketId(), r.id()).orElse(null);
            boolean waiting = f.pendingSlipId() != null;
            boolean paid = !waiting && s.amountPayable() != null && s.amountPayable().signum() > 0 && s.amountPaid() != null
                && s.amountPaid().compareTo(s.amountPayable()) >= 0;
            Long slip = reader == InvoiceReader.WAREHOUSE ? null : waiting ? f.pendingSlipId() : paid ? f.confirmedSlipId() : null;
            boolean deducted = expected != null && expected.depositShare().signum() > 0;
            return new DeliveryRequestDtos.InvoiceQueueItem(r.id(), r.ticketId(), r.roundNo(), displayCode(s),
                row.buyer().name(), s.projectName(), s.createdByName(), r.forwardedAt(), r.requestedDate(),
                laterQty(r.ticketId()), r.plannedShipDate(), rounds.invoiceFileIdSinceForward(r.id()).isPresent(),
                f.toDto(row.buyer().taxId(), row.buyer().branch()),
                new DeliveryRequestDtos.InvoiceMoney(waiting ? "SLIP_PENDING" : paid ? "PAID" : "UNPAID", slip,
                    expected == null ? null : expected.amount(), deducted ? expected.depositShare() : null,
                    deducted ? f.depositNumber() : null));
        }).toList();
    }

    /** The shipping report (spec 0015 S3; the invoice total only, never other money). Readers: warehouse, CEO, account, oversight readers, invoice issuers and
     * the sales team; a plain rep sees only the deals they own or keyed. Import never reads it. */
    public DeliveryRequestDtos.ReportResponse report(LocalDate from, LocalDate to, String status, String q,
                                                     Integer page, Integer size, UserPrincipal actor) {
        boolean wide = reportReaderIsWide(actor);
        var pr = PageRequest.resolve(page, size == null ? 50 : size);
        return rounds.report(from, to, status == null || status.isBlank() ? null : status, q, wide ? null : actor.id(), pr);
    }

    /** Most rows one export carries; a wider filter is cut here (the screen says so). */
    public static final int EXPORT_MAX_ROWS = 5000;

    /** The report's rows as an Excel workbook (spec 0023 p12): same readers, filters and order as {@link #report}, every
     * page. The amount column holds the stored invoice total for every reader, the warehouse too (owner ruling 2026-12-14), the same value the
     * report screen shows. */
    public ReportFile exportReport(LocalDate from, LocalDate to, String status, String q, UserPrincipal actor) {
        boolean wide = reportReaderIsWide(actor);
        // One row past the cap says the filter was wider than the file.
        var rows = rounds.reportExport(from, to, status == null || status.isBlank() ? null : status, q, wide ? null : actor.id(),
            EXPORT_MAX_ROWS + 1);
        boolean cut = rows.size() > EXPORT_MAX_ROWS;
        return new ReportFile(ShippingReportExporter.write(cut ? rows.subList(0, EXPORT_MAX_ROWS) : rows), cut ? EXPORT_MAX_ROWS : rows.size(), cut);
    }

    /** The Excel workbook for these rounds (the desk's filtered rows): the report's own columns and readers; a rep gets only the
     * deals they own or keyed. One id past {@link #EXPORT_MAX_ROWS} says the filter was wider than the file. */
    public ReportFile exportRounds(List<Long> ids, UserPrincipal actor) {
        boolean wide = reportReaderIsWide(actor);
        boolean cut = ids.size() > EXPORT_MAX_ROWS;
        var rows = rounds.reportExportByIds(cut ? ids.subList(0, EXPORT_MAX_ROWS) : ids, wide ? null : actor.id());
        return new ReportFile(ShippingReportExporter.write(rows), rows.size(), cut);
    }

    /** The export's workbook, how many rows it holds, and whether the filter matched more than {@link #EXPORT_MAX_ROWS}. */
    public record ReportFile(byte[] workbook, int rows, boolean truncated) {}

    /** Whether the person reads every round's own page (the report and {@link #detail}); false for a rep who reads only their own jobs. */
    public boolean readsEveryRound(UserPrincipal actor) {
        return !"import".equals(actor.role()) && (WarehouseStaff.is(actor) || List.of("account", "ceo", "sales_manager").contains(actor.role())
            || holdsGrant(actor) || OversightReader.holder(actor, employees::canReadAllSales)
            || employees.canManageAllSalesDocuments(actor));
    }

    /** Who reads the report and the round page (S3, S4): true = every row, false = a rep's own jobs only; a 403 for the rest. */
    private boolean reportReaderIsWide(UserPrincipal actor) {
        if ("import".equals(actor.role())) {
            throw new ApiException(HttpStatus.FORBIDDEN, FORBIDDEN);
        }
        boolean wide = readsEveryRound(actor);
        if (!wide && !"sales".equals(actor.role())) {
            throw new ApiException(HttpStatus.FORBIDDEN, FORBIDDEN);
        }
        return wide;
    }

    /**
     * One round for its own page (spec 0015 S4): the round as the reader may see it, the order it belongs to and its history
     * (S2 events, oldest first). Same readers and row rule as {@link #report}; a draft is sales' private work (404). The
     * warehouse reads the invoice total and no other money; nothing here writes.
     */
    public DeliveryRequestDtos.DetailResponse detail(long rid, UserPrincipal actor) {
        boolean wide = reportReaderIsWide(actor);
        var round = rounds.findById(rid).orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "ไม่พบคำขอส่งของที่ขอ"));
        if (DeliveryRequestDtos.DRAFT.equals(round.status())) {
            throw new ApiException(HttpStatus.NOT_FOUND, "ไม่พบคำขอส่งของที่ขอ");
        }
        TicketSummaryDto s = summary(round.ticketId());
        if (!wide && s.createdById() != actor.id() && !java.util.Objects.equals(s.keyedById(), actor.id())) {
            throw new ApiException(HttpStatus.FORBIDDEN, FORBIDDEN);
        }
        boolean warehouse = WarehouseStaff.is(actor);
        Memo memo = memoFor(actor);
        boolean writer = !warehouse && ticketService.canWriteDeliveryRounds(s, actor);
        memo.statusWriter = writer;
        memo.codeCreator = employees.canManageAllSalesDocuments(actor);
        // canWrite stays false: this page is read only, so no edit lines, no name choices.
        RoundDto dto = toDto(round, s, false, warehouse, holdsGrant(actor), VoidCtx.NONE, memo);
        var events = rounds.events(rid).stream()
            .map(e -> new DeliveryRequestDtos.EventDto(e.kind(), e.shipStatus(), e.reason(), e.actorName(), e.createdAt())).toList();
        boolean canChange = DeliveryRequestDtos.INVOICED.equals(round.status()) && (warehouse || writer);
        boolean canAttach = canChange && countedFiles(rid) < MAX_FILES_PER_ROUND;
        return new DeliveryRequestDtos.DetailResponse(dto, orderRef(s), events, round.paymentState(), canAttach, canChange);
    }

    /** The confirmed invoices, newest first, a page at a time (ออกแล้ว). {@code canVoid} is the round's own void rule (the
     * same VoidCtx check the order page uses), and only for the grant holder: account and the warehouse read this page. */
    public DeliveryRequestDtos.IssuedInvoicesResponse issuedInvoices(String q, Long repId, Integer page, UserPrincipal actor) {
        InvoiceReader reader = requireInvoiceReader(actor);
        boolean account = reader == InvoiceReader.ACCOUNT;
        boolean warehouse = reader == InvoiceReader.WAREHOUSE;
        var pr = PageRequest.resolve(page, INVOICE_PAGE);
        var list = rounds.issued(q, repId, account, pr);
        var ids = list.stream().map(DeliveryRequestRepository.Row::id).toList();
        var names = rounds.fileNames(list.stream().map(DeliveryRequestRepository.Row::invoiceAttachmentId)
            .filter(java.util.Objects::nonNull).toList());
        Map<Long, TicketSummaryDto> summaries = summariesOf(list);
        Map<Long, VoidCtx> ctx = new java.util.HashMap<>();
        Map<Long, Boolean> accountScope = new java.util.HashMap<>();
        Map<Long, Integer> issuances = new java.util.HashMap<>();
        Map<Long, Memo> memos = new java.util.HashMap<>();
        var withProof = rounds.roundsWithPaymentProof(ids);
        var facts = rounds.rowFacts(ids);
        var items = list.stream().map(r -> {
            TicketSummaryDto s = summaries.get(r.ticketId());
            RoundBuyer buyer = roundBuyer(r, s, memos.computeIfAbsent(r.ticketId(), t -> new Memo()));
            var f = facts.get(r.id());
            boolean canVoid = reader == InvoiceReader.HOLDER
                && ctx.computeIfAbsent(r.ticketId(), t -> voidCtx(t, true)).blocked(r) == null;
            // This invoice's own slip; one confirmed as paid without it falls back to the order's newest confirmed slip.
            Long slip = warehouse ? null : f.invoiceSlipId() != null ? f.invoiceSlipId()
                : "PAID".equals(r.paymentState()) ? f.confirmedSlipId() : null;
            // Who may (requireInvoiceCorrector): a holder, or account inside its scope.
            boolean corrector = reader == InvoiceReader.HOLDER
                || reader == InvoiceReader.ACCOUNT && accountScope.computeIfAbsent(r.ticketId(), tickets::isInAccountScope);
            boolean canEditTotal = corrector && DealLifecycle.ACTIVE.equals(s.lifecycle()) && !recordedMoney(r);
            // Read only when there is a deposit: that is what the expected total is worth showing for.
            var expected = values == null || !f.hasDeposit() ? null : values.expected(r.ticketId(), r.id()).orElse(null);
            BigDecimal deposit = deductedDeposit(r, expected);
            return new DeliveryRequestDtos.IssuedInvoiceItem(r.id(), r.ticketId(), r.roundNo(), displayCode(s),
                buyer.name(), s.projectName(), r.invoiceNumber(), r.invoiceDate(),
                r.invoiceAttachmentId(), names.get(r.invoiceAttachmentId()), r.invoiceTotal(),
                warehouse ? null : r.recordedAmount(), r.paymentState(), r.invoicedAt(), canVoid, withProof.contains(r.id()),
                issuances.computeIfAbsent(r.ticketId(), rounds::invoiceVoids), f.toDto(buyer.taxId(), buyer.branch()),
                new DeliveryRequestDtos.InvoiceMoney(r.paymentState(), slip, r.invoiceTotal(), deposit, deposit == null ? null : f.depositNumber()),
                canEditTotal, canEditTotal ? expected : null, f.invoiceSlipPending());
        }).toList();
        return new DeliveryRequestDtos.IssuedInvoicesResponse(items, pr.page(), pr.size(), rounds.countIssued(q, repId, account));
    }

    /** The deposit an issued invoice took off, only when its total is the round's value less that share (a typed total that is
     * something else says nothing about the deposit). Within a baht, for hand rounding. */
    private static BigDecimal deductedDeposit(DeliveryRequestRepository.Row r, DeliveryRequestDtos.ExpectedDto e) {
        if (e == null || r.invoiceTotal() == null) {
            return null;
        }
        return e.depositShare().signum() > 0 && e.amount().subtract(r.invoiceTotal()).abs().compareTo(BigDecimal.ONE) <= 0
            ? e.depositShare() : null;
    }

    /** The cancelled invoices, newest first, a page at a time (ยกเลิก): each as it was issued, from the copy its void kept. */
    public DeliveryRequestDtos.CancelledInvoicesResponse cancelledInvoices(String q, Long repId, Integer page, UserPrincipal actor) {
        boolean account = requireInvoiceReader(actor) == InvoiceReader.ACCOUNT;
        var pr = PageRequest.resolve(page, INVOICE_PAGE);
        return new DeliveryRequestDtos.CancelledInvoicesResponse(rounds.cancelled(q, repId, account, pr), pr.page(), pr.size(),
            rounds.countCancelled(q, repId, account));
    }

    /** The three cards, each the size of the list the same filters give. */
    public DeliveryRequestDtos.InvoiceCounts invoiceCounts(String q, Long repId, UserPrincipal actor) {
        InvoiceReader reader = requireInvoiceReader(actor);
        boolean account = reader == InvoiceReader.ACCOUNT;
        return new DeliveryRequestDtos.InvoiceCounts(queueRows(q, repId, reader).size(), rounds.countIssued(q, repId, account),
            rounds.countCancelled(q, repId, account), rounds.invoiceReps(account));
    }

    /** The issuer attaches (or replaces) payment proof on a FORWARDED or INVOICED round. On FORWARDED it is record only.
     * On an INVOICED round it goes to account as a waiting slip, as a PAID confirm would have sent it, and the round turns PAID. */
    @Transactional
    public DeliveryRequestDtos.PaymentProofResponse attachPaymentProof(long rid, MultipartFile file, int invoiceIssuance, UserPrincipal actor) {
        requireGrantHolder(actor);
        var round = lockedRound(rid);
        if (!Set.of(DeliveryRequestDtos.FORWARDED, DeliveryRequestDtos.INVOICED).contains(round.status())) {
            throw new ApiException(HttpStatus.CONFLICT, "คำขอนี้ไม่ได้รอออกใบกำกับหรือออกใบกำกับแล้ว");
        }
        // A delayed or retried upload must not land on the invoice that replaces a voided one.
        if (invoiceIssuance != rounds.invoiceVoids(round.ticketId())) {
            throw new ApiException(HttpStatus.CONFLICT, "มีการยกเลิกใบกำกับของงานนี้แล้ว กรุณาตรวจสอบใบกำกับ แล้วแนบหลักฐานอีกครั้ง");
        }
        String mime = allowedMime(file);
        FileStorageService.StoredFile stored = fileStorage.store("tickets", round.ticketId(), file, Set.of());
        fileStorage.deleteOnRollback(stored);
        rounds.deletePaymentProofs(rid).forEach(fileStorage::deleteOnCommit);
        attachments.save(round.ticketId(), null, stored.fileName(), stored.filePath(), mime, stored.fileSize(),
            AttachType.PAYMENT_PROOF, actor.id(), rid, "ISSUER");
        TicketSummaryDto s = summary(round.ticketId());
        SlipOutcome slip = null;
        if (DeliveryRequestDtos.INVOICED.equals(round.status())) {
            // one slip per invoice: a replaced proof after account has this invoice's slip must not count the money twice
            slip = rounds.invoiceSlipSent(rid, round.invoiceNumber()) ? SlipOutcome.NONE
                : sendProofToAccount(rid, s, round.invoiceNumber(), round.invoiceDate(), round.invoiceTotal(), actor);
            rounds.setPaymentState(rid, "PAID");
        }
        return new DeliveryRequestDtos.PaymentProofResponse(
            toDto(rounds.findById(rid).orElseThrow(), s, false, false, true, voidCtx(s.id(), true)), slip == null ? null : slip.name());
    }

    /** May check and issue a tax invoice: a grant holder or the warehouse manager (auth/TaxInvoiceIssuer, the one rule). */
    private void requireIssuer(UserPrincipal actor) {
        requireNotImport(actor);
        if (!TaxInvoiceIssuer.may(actor, employees)) {
            throw new ApiException(HttpStatus.FORBIDDEN, FORBIDDEN);
        }
    }

    /** The grant alone: what only the issuer does (payment proof). Reading the ใบกำกับภาษี page is {@link #requireInvoiceReader}. */
    private void requireGrantHolder(UserPrincipal actor) {
        requireNotImport(actor);
        if (!holdsGrant(actor)) {
            throw new ApiException(HttpStatus.FORBIDDEN, FORBIDDEN);
        }
    }

    /** The grant counts for everyone but the import role (price-free, whatever the grant says). Money is shown by this, not by {@link TaxInvoiceIssuer#may}. */
    private boolean holdsGrant(UserPrincipal actor) {
        return TaxInvoiceIssuer.holdsGrant(actor, employees);
    }

    /** Import stays price-free: even holding the grant it cannot issue (or confirm, or void) a tax invoice. */
    private static void requireNotImport(UserPrincipal actor) {
        if ("import".equals(actor.role())) {
            throw new ApiException(HttpStatus.FORBIDDEN, "บทบาทนำเข้าไม่สามารถออกใบกำกับได้");
        }
    }

    private DeliveryRequestRepository.Row lockedRound(long rid) {
        var round = rounds.findById(rid).orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "ไม่พบคำขอส่งของที่ขอ"));
        tickets.lockTicketForUpdate(round.ticketId());
        return rounds.findById(rid).orElseThrow();
    }

    /** Spec 0028: a round marked invoiced outside goes to the issuers at send (FORWARDED); the warehouse check is a separate step. */
    private static boolean uncheckedOutside(DeliveryRequestRepository.Row round) {
        return round.invoicedOutside() && round.warehouseCheckedAt() == null
            && Set.of(DeliveryRequestDtos.FORWARDED, DeliveryRequestDtos.INVOICED).contains(round.status());
    }

    private static void requireForwarded(DeliveryRequestRepository.Row round) {
        if (!DeliveryRequestDtos.FORWARDED.equals(round.status())) {
            throw new ApiException(HttpStatus.CONFLICT, "เรื่องนี้ถูกดำเนินการแล้ว");
        }
    }

    /** Warehouse staff only (403), the round locked and re-read, still SENT (else 409); also an invoiced outside round not yet checked. */
    private DeliveryRequestRepository.Row lockedWarehouseRound(long rid, UserPrincipal actor) {
        if (!WarehouseStaff.is(actor)) {
            throw new ApiException(HttpStatus.FORBIDDEN, FORBIDDEN);
        }
        var round = rounds.findById(rid).orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "ไม่พบคำขอส่งของที่ขอ"));
        tickets.lockTicketForUpdate(round.ticketId());
        round = rounds.findById(rid).orElseThrow();
        if (!DeliveryRequestDtos.SENT.equals(round.status()) && !uncheckedOutside(round)) {
            throw new ApiException(HttpStatus.CONFLICT, "เรื่องนี้ถูกดำเนินการแล้ว");
        }
        return round;
    }

    /** A DRAFT is the sales side's private work: the warehouse cannot touch it. */
    private void requireWarehouseRead(DeliveryRequestRepository.Row round) {
        if (DeliveryRequestDtos.DRAFT.equals(round.status())) {
            throw new ApiException(HttpStatus.FORBIDDEN, FORBIDDEN);
        }
    }

    @Transactional
    public RoundDto send(long rid, List<SystemDocRef> systemDocs, UserPrincipal actor) {
        return send(rid, systemDocs, null, null, actor);
    }

    @Transactional
    public RoundDto send(long rid, List<SystemDocRef> systemDocs, BigDecimal preDeposit, java.time.LocalDate preDepositDate,
                         UserPrincipal actor) {
        return send(rid, systemDocs, preDeposit, preDepositDate, null, actor);
    }

    /** {@code preDeposit}: required (0 or more) only when this send makes the deal pre-portal; see {@link PrePortal}.
     * {@code customerCode} (spec 0022): optional; null, blank or unknown leaves the round's รหัสลูกค้า as it is. Never required. */
    @Transactional
    public RoundDto send(long rid, List<SystemDocRef> systemDocs, BigDecimal preDeposit, java.time.LocalDate preDepositDate,
                         String customerCode, UserPrincipal actor) {
        var round = rounds.findById(rid).orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "ไม่พบคำขอส่งของที่ขอ"));
        long ticketId = round.ticketId();
        TicketSummaryDto s = summary(ticketId);
        requireWrite(s, actor);
        // Before the row lock: the confirm takes the advisory lock, then the row (and so does PrePortal's flag write).
        requireEditable(round);
        // A deal with no payment status and no promotion event is an old one from before the portal: confirm its order from
        // the chosen quotation, mark it pre-portal with the deposit already paid, and move it to delivery. A pre_portal deal
        // made at the import stage only gets the confirm.
        boolean notConfirmed = isOldDeal(s);
        Long chosen = round.quotationId() != null ? validQuotation(ticketId, round.quotationId())
            : resolveQuotation(ticketId, null);
        if (notConfirmed && DealLifecycle.ACTIVE.equals(s.lifecycle())) {
            if (chosen == null) {
                throw new ApiException(HttpStatus.CONFLICT, "เลือกใบเสนอราคาของคำขอนี้ก่อนส่ง");
            }
            if (asksPreDeposit(s)) {
                prePortal.confirmAndMark(ticketId, chosen, preDeposit, preDepositDate, actor);
            } else {
                prePortal.ensureOrderConfirmed(ticketId, chosen, actor);
            }
            tickets.updateSalesStage(ticketId, DealStage.DELIVERY_SCHEDULING);
            tickets.addEvent(ticketId, actor.id(), actor.name(), TicketEventKind.STAGE_CHANGED, s.salesStage(),
                DealStage.DELIVERY_SCHEDULING, TicketRepository.PRE_PORTAL_SEND_STAGE_NOTE);
            s = summary(ticketId);
        } else {
            if (orderAutoConfirm != null && DealLifecycle.ACTIVE.equals(s.lifecycle())) {
                orderAutoConfirm.ensureOrderConfirmed(ticketId, actor); // a deal never confirmed by hand: its one approved quotation is the order
            }
            prePortal.ensureOrderConfirmed(ticketId, round.quotationId(), actor);
        }
        // The PDFs are rendered BEFORE the row lock (a render can be slow); the lock only stores them, after re-checking
        // that the document set is still the one rendered.
        Long preQuotationId = round.quotationId() != null ? validQuotation(ticketId, round.quotationId()) : resolveQuotation(ticketId, null);
        Map<SystemDocRef, RenderedDoc> rendered = preQuotationId == null ? Map.of()
            : renderSystemDocs(ticketId, validDocs(ticketId, rid, systemDocs, preQuotationId), actor);
        tickets.lockTicketForUpdate(ticketId);
        round = rounds.findById(rid).orElseThrow();
        requireEditable(round);
        if (round.invoiceCustomerId() == null) {
            throw new ApiException(HttpStatus.CONFLICT, "เลือกลูกค้าที่จะออกใบกำกับภาษีก่อนส่ง");
        }
        // 1. the order must be confirmed (it has lines) and live; 2. a quotation; 3. coverage.
        if (!DealLifecycle.ACTIVE.equals(s.lifecycle()) || !rounds.hasItems(ticketId)) {
            throw new ApiException(HttpStatus.CONFLICT, "ต้องยืนยันออเดอร์ก่อนจึงจะขอออกใบกำกับได้");
        }
        Long quotationId = round.quotationId() != null ? validQuotation(ticketId, round.quotationId())
            : resolveQuotation(ticketId, null);
        if (quotationId == null) {
            throw new ApiException(HttpStatus.CONFLICT, "เลือกใบเสนอราคาของคำขอนี้ก่อนส่ง");
        }
        // An old deal's picks are keyed by quotation line: map them onto the order lines the confirm just made.
        // Read under the ticket lock, so a pick saved while the PDFs rendered is the one sent.
        Map<Long, BigDecimal> quotationPicks = rounds.draftPicks(rid);
        Map<Long, BigDecimal> picks = new java.util.LinkedHashMap<>(rounds.storedPicks(rid));
        if (!quotationPicks.isEmpty()) {
            Map<Long, Long> itemOf = rounds.itemIdByQuotationItem(ticketId);
            picks.clear();
            quotationPicks.forEach((quotationItem, qty) -> {
                Long item = itemOf.get(quotationItem);
                if (item == null) {
                    throw new ApiException(HttpStatus.CONFLICT, "รายการในใบเสนอราคาเปลี่ยนไป กรุณาเลือกจำนวนอีกครั้ง");
                }
                picks.put(item, qty);
            });
        }
        List<DeliveryRequestRepository.Coverage> lines = picked(ticketId, rid, picks);
        if (lines.isEmpty()) {
            throw new ApiException(HttpStatus.CONFLICT, "ทุกรายการมีคำขอส่งของครอบคลุมแล้ว");
        }
        Map<SystemDocRef, String> docNumbers = validDocs(ticketId, rid, systemDocs, quotationId);
        boolean same = docNumbers.size() == rendered.size() && docNumbers.entrySet().stream()
            .allMatch(e -> rendered.containsKey(e.getKey()) && rendered.get(e.getKey()).number().equals(e.getValue()));
        if (!same) {
            throw new ApiException(HttpStatus.CONFLICT, "เอกสารของคำขอนี้เปลี่ยนไประหว่างส่ง ลองอีกครั้ง");
        }
        rounds.updateDraft(rid, quotationId, round.note(), null);
        rounds.replaceLines(rid, lines);
        rounds.setDraftPicks(rid, null);
        storeSystemDocs(ticketId, rid, rendered, actor);
        // Never blocks: an unknown or blank code is ignored and the round keeps what it had (spec 0022).
        String wantedCode = lenientCustomerCode(customerCode);
        if (wantedCode != null) {
            applyCustomerCode(rounds.findById(rid).orElseThrow(), ticketId, wantedCode, actor);
        }
        if (round.invoicedOutside() && TaxInvoiceIssuer.withPlanner(notifications.taxInvoiceIssuerIds(), employees).isEmpty()) {
            // as forward: a round handed to the issuers with nobody to take it would sit forwarded for good
            throw new ApiException(HttpStatus.CONFLICT, "ยังไม่มีผู้ออกใบกำกับภาษีในระบบ กรุณาแจ้งผู้ดูแล");
        }
        rounds.markSent(rid, actor.id());
        var sentRow = rounds.findById(rid).orElseThrow();
        String message = displayCode(s) + " คำขอส่งของ ครั้งที่ " + round.roundNo() + " · " + buyerName(sentRow, s)
            + (laterQty(ticketId).signum() > 0 ? " · ส่งบางส่วน" : "") + placeText(sentRow) + " · ฝ่ายขายขอออกใบกำกับ รอคลังตรวจเอกสาร";
        tickets.addEvent(ticketId, actor.id(), actor.name(), TicketEventKind.DELIVERY_REQUEST_SENT, null, null,
            "ขอออกใบกำกับ คำขอส่งของ ครั้งที่ " + round.roundNo());
        String link = "/tickets/" + ticketId + "?tab=ship";
        // Only the warehouse manager acts on it (the server-set cc is copied on the mail); the invoice issuer hears on forward.
        // Always, even when she sent it herself: every new job in her queue alerts her once, by bell and mail. The configured cc stays.
        String ref = displayCode(s) + " ครั้งที่ " + round.roundNo();
        notifications.notifyWarehouseAlert(WarehouseStaff.managerRecipientIds(employees), TicketEventKind.DELIVERY_REQUEST_SENT,
            NEW_JOB_CHECK_TITLE, NEW_JOB_CHECK_TITLE + " · " + ref,
            alertBody("ฝ่ายขายส่งคำขอส่งของใหม่ งานเข้าคิวรอส่งแล้ว", s, sentRow, "ตรวจเอกสาร แล้วออกใบกำกับภาษี หรือส่งต่อให้ Sales Support"),
            managerAlertLink(displayCode(s)), true);
        if (sentRow.invoicedOutside()) {
            // Spec 0028: sent straight to the issuers (FORWARDED, see markSent): they are told as a forward tells them.
            List<Long> issuers = TaxInvoiceIssuer.withPlanner(notifications.taxInvoiceIssuerIds(), employees).stream()
                .filter(id -> id != actor.id()).toList();
            notifications.notifyTaxInvoiceIssuers(issuers, TicketEventKind.DELIVERY_REQUEST_FORWARDED,
                displayCode(s) + " คำขอส่งของ ครั้งที่ " + round.roundNo() + " · " + buyerName(sentRow, s)
                    + " · ฝ่ายขายออกใบกำกับนอกระบบแล้ว รอยืนยันใบกำกับในระบบ",
                "/tickets/" + s.id() + "?view=issue");
        }
        return toDto(rounds.findById(rid).orElseThrow(), s, true, false, false, VoidCtx.NONE, writeMemo(actor));
    }

    /** Each requested document must be an issued or approved document of this order, and a deposit notice or remaining
     * invoice must belong to the round's quotation: else 400, nothing stored. One that names no quotation of this order
     * (blank, a PO number) is attachable only when the order has a single quotation to belong to. */
    private Map<SystemDocRef, String> validDocs(long ticketId, long rid, List<SystemDocRef> docs, Long quotationId) {
        Map<SystemDocRef, String> out = new java.util.LinkedHashMap<>();
        for (SystemDocRef d : docs == null ? List.<SystemDocRef>of() : docs) {
            if (d == null || d.kind() == null) {
                throw new ApiException(HttpStatus.BAD_REQUEST, NOT_THIS_DEAL);
            }
            String number = rounds.systemDocNumber(ticketId, d.kind(), d.id())
                .orElseThrow(() -> new ApiException(HttpStatus.BAD_REQUEST, NOT_THIS_DEAL));
            if ("DEPOSIT_NOTICE".equals(d.kind()) || "REMAINING_INVOICE".equals(d.kind())) {
                requireOfQuotation(ticketId, d, quotationId);
            }
            if ("REMAINING_INVOICE".equals(d.kind()) && rounds.invoiceOfAnotherRound(d.id(), rid)) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "ใบแจ้งหนี้นี้เป็นของคำขอส่งของอื่น");
            }
            out.putIfAbsent(d, number);
        }
        return out;
    }

    private void requireOfQuotation(long ticketId, SystemDocRef d, Long quotationId) {
        String ref = rounds.docQuotationNumber(ticketId, d.kind(), d.id());
        List<ApprovedQuotationDto> approved = rounds.approvedQuotations(ticketId);
        var named = ref == null ? null : approved.stream().filter(q -> ref.equals(q.number())).findFirst().orElse(null);
        boolean ok = named != null ? quotationId != null && named.id() == quotationId : approved.size() == 1;
        if (!ok) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "เอกสารนี้ไม่ใช่ของใบเสนอราคาที่เลือกสำหรับคำขอนี้");
        }
    }

    private static final java.util.regex.Pattern DOC_KEY = java.util.regex.Pattern.compile("(QUOTATION|DEPOSIT_NOTICE|REMAINING_INVOICE|IMPORT_REQUEST):\\d{1,18}");

    /** The unticked keys: a malformed key (or a comma) is a 400; a well-formed key that is no longer one of this order's
     * candidate documents (superseded since it was saved) is dropped; the kept list is no longer than the candidates. */
    private List<String> validUnticked(long ticketId, List<String> keys) {
        if (keys == null) {
            return null;
        }
        for (String k : keys) {
            if (k == null || !DOC_KEY.matcher(k).matches()) {
                throw new ApiException(HttpStatus.BAD_REQUEST, NOT_THIS_DEAL);
            }
        }
        java.util.Set<String> candidates = rounds.candidateDocKeys(ticketId);
        List<String> kept = keys.stream().filter(candidates::contains).toList();
        if (kept.size() > Math.min(candidates.size(), 100)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, NOT_THIS_DEAL);
        }
        return kept;
    }

    private record RenderedDoc(String number, byte[] pdf) {}

    /** Renders each document with the SENDER's own access (no lock held), so the warehouse sees the document as it was
     * when sent whatever is revised afterwards. */
    private Map<SystemDocRef, RenderedDoc> renderSystemDocs(long ticketId, Map<SystemDocRef, String> docs, UserPrincipal actor) {
        Map<SystemDocRef, RenderedDoc> out = new java.util.LinkedHashMap<>();
        for (var e : docs.entrySet()) {
            SystemDocRef d = e.getKey();
            byte[] pdf;
            try {
                pdf = switch (d.kind()) {
                    case "QUOTATION" -> rounds.isLegacyPricingQuotation(d.id())
                        ? customerQuotations.renderPdf(d.id(), actor)
                        : quotations.renderPdfForDealDocument(d.id(), ticketId, actor);
                    case "DEPOSIT_NOTICE" -> depositNotices.getPdf(d.id(), actor);
                    case "REMAINING_INVOICE" -> remainingInvoices.getPdf(d.id(), actor);
                    default -> importRequests.renderStored(d.id(), actor);
                };
            } catch (th.co.glr.hr.common.LibreOfficePdfConverter.TryAgainException ex) {
                throw ex;
            } catch (ApiException ex) {
                if (ex.getStatus().is4xxClientError()) {
                    throw ex;
                }
                throw renderFailed(e.getValue());
            } catch (RuntimeException ex) {
                throw renderFailed(e.getValue());
            }
            if (pdf.length > fileStorage.maxUploadBytes()) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "เอกสาร " + e.getValue() + " มีขนาดใหญ่เกินไป (ขนาดสูงสุดที่รองรับคือ "
                    + (fileStorage.maxUploadBytes() / (1024 * 1024)) + " MB)");
            }
            out.put(d, new RenderedDoc(e.getValue(), pdf));
        }
        return out;
    }

    /** Stores the rendered copies on the round (under the row lock); a re-send replaces this round's earlier copies. */
    private void storeSystemDocs(long ticketId, long rid, Map<SystemDocRef, RenderedDoc> docs, UserPrincipal actor) {
        rounds.deleteSystemDocs(rid).forEach(fileStorage::deleteOnCommit);
        for (var doc : docs.values()) {
            String name = doc.number().replaceAll("[\\\\/]", "-") + ".pdf";
            FileStorageService.StoredFile stored = fileStorage.storeBytes("tickets", ticketId, name, "application/pdf", doc.pdf());
            fileStorage.deleteOnRollback(stored);
            attachments.save(ticketId, null, stored.fileName(), stored.filePath(), stored.mimeType(), stored.fileSize(),
                AttachType.SYSTEM_DOC, actor.id(), rid, "SYSTEM");
        }
    }

    private static ApiException renderFailed(String docNumber) {
        return new ApiException(HttpStatus.CONFLICT, "สร้างไฟล์ " + docNumber + " ไม่สำเร็จ ลองอีกครั้ง");
    }

    // ── helpers ───────────────────────────────────────────────────────────────────────────

    private TicketSummaryDto summary(long ticketId) {
        return tickets.findSummaryById(ticketId)
            .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "ไม่พบงานนี้"));
    }

    private void requireWrite(TicketSummaryDto s, UserPrincipal actor) {
        if (!ticketService.canWriteDeliveryRounds(s, actor)) {
            throw new ApiException(HttpStatus.FORBIDDEN, FORBIDDEN);
        }
    }

    private void requireEditable(DeliveryRequestRepository.Row round) {
        if (!EDITABLE.contains(round.status())) {
            throw new ApiException(HttpStatus.CONFLICT, "เรื่องนี้ส่งไปแล้ว");
        }
    }

    private String startBlockedReason(TicketSummaryDto s, boolean canWrite, List<ApprovedQuotationDto> approved) {
        if (!canWrite) {
            return "ฝ่ายขายเจ้าของงานเป็นผู้ขอออกใบกำกับ";
        }
        if (!DealLifecycle.ACTIVE.equals(s.lifecycle())) {
            return "งานนี้ไม่ได้เปิดอยู่ ขอออกใบกำกับไม่ได้";
        }
        if (approved.isEmpty()) {
            if (rounds.hasAcceptedPricingQuotation(s.id())) {
                return "ลูกค้าตอบรับใบเสนอราคาแล้ว ต้องยืนยันออเดอร์ก่อนจึงจะขอออกใบกำกับได้";
            }
            return "ต้องมีใบเสนอราคาที่อนุมัติแล้ว";
        }
        // An old deal is confirmed by its first send, so it has no lines to cover yet.
        if (unconfirmed(s)) {
            return null;
        }
        if (!rounds.hasItems(s.id())) {
            return "ต้องยืนยันออเดอร์ก่อนจึงจะขอออกใบกำกับได้";
        }
        if (rounds.coverage(s.id(), 0).stream().noneMatch(c -> c.remaining().signum() > 0)) {
            return "ทุกรายการมีคำขอส่งของครอบคลุมแล้ว";
        }
        return null;
    }

    /** The given quotation, or the only approved one; null when several are approved and none was chosen. */
    private Long resolveQuotation(long ticketId, Long wanted) {
        if (wanted != null) {
            return validQuotation(ticketId, wanted);
        }
        List<ApprovedQuotationDto> approved = rounds.approvedQuotations(ticketId);
        return approved.size() == 1 ? approved.get(0).id() : null;
    }

    private Long validQuotation(long ticketId, long quotationId) {
        if (rounds.approvedQuotations(ticketId).stream().noneMatch(q -> q.id() == quotationId)) {
            throw new ApiException(HttpStatus.CONFLICT, "ใบเสนอราคานี้ไม่ใช่ของออเดอร์นี้หรือยังไม่ได้อนุมัติ");
        }
        return quotationId;
    }

    /** The canonical MIME to store. The extension must be allowed; a blank or octet-stream declared type is decided by
     * the extension, any other declared type must itself be allowed. */
    private String allowedMime(MultipartFile file) {
        String name = file.getOriginalFilename() == null ? "" : file.getOriginalFilename();
        String ext = name.contains(".") ? name.substring(name.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT) : "";
        String byExt = MIME_BY_EXT.get(ext);
        if (byExt == null) {
            throw new ApiException(HttpStatus.BAD_REQUEST, TYPES_MESSAGE);
        }
        String declared = file.getContentType() == null ? "" : file.getContentType().toLowerCase(Locale.ROOT).trim();
        if (declared.isEmpty() || "application/octet-stream".equals(declared)) {
            return byExt;
        }
        if (!ALLOWED_MIME.contains(declared)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, TYPES_MESSAGE);
        }
        return declared;
    }

    /** Per-list answers that do not change between the rounds of one ticket (the buyer by quotation number), so a list costs one lookup each, not one per round. */
    private static final class Memo {
        final Map<String, DepositNoticeService.QuotationBuyer> buyers = new java.util.HashMap<>();
        Integer invoiceIssuance;
        boolean planner;
        boolean statusWriter;
        /** Sales Support (the MANAGE_ALL_SALES_DOCUMENTS holder): may add a รหัสลูกค้า to the register. */
        boolean codeCreator;
    }

    private RoundDto toDto(DeliveryRequestRepository.Row r, TicketSummaryDto s, boolean canWrite, boolean warehouse,
                           boolean issuerFlag, VoidCtx vctx) {
        return toDto(r, s, canWrite, warehouse, issuerFlag, vctx, new Memo());
    }

    private RoundDto toDto(DeliveryRequestRepository.Row r, TicketSummaryDto s, boolean canWrite, boolean warehouse,
                           boolean issuerFlag, VoidCtx vctx, Memo memo) {
        boolean editable = canWrite && EDITABLE.contains(r.status());
        boolean draft = DeliveryRequestDtos.DRAFT.equals(r.status());
        List<LineDto> lines = draft || editable ? editableLines(r, s) : rounds.lines(r.id());
        InvoiceDto invoice = r.invoiceNumber() == null ? null : new InvoiceDto(r.invoiceNumber(), r.invoiceDate(),
            r.invoiceTotal(), warehouse ? null : r.recordedAmount(), warehouse ? null : r.receiptId(),
            r.invoiceAttachmentId(), r.invoicedByName(), r.invoicedAt(), warehouse ? null : r.paymentState(),
            !warehouse && DeliveryRequestDtos.INVOICED.equals(r.status()) && "PAID".equals(r.paymentState())
                && rounds.invoiceSlipSent(r.id(), r.invoiceNumber()));
        boolean canIssue = (issuerFlag && DeliveryRequestDtos.FORWARDED.equals(r.status()))
            || (memo.planner && (DeliveryRequestDtos.FORWARDED.equals(r.status()) || DeliveryRequestDtos.SENT.equals(r.status())));
        boolean invoiced = DeliveryRequestDtos.INVOICED.equals(r.status());
        String voidBlock = invoiced ? vctx.blocked(r) : null;
        // Request #141: only the warehouse manager records, on any sent request (an invoiced one, or one whose goods leave
        // before the invoice, which takes the existing no-invoice note).
        boolean recordable = memo.planner && !draft && !DeliveryRequestDtos.RETURNED.equals(r.status())
            && !(r.invoicedOutside() && r.warehouseCheckedAt() == null)
            && DealLifecycle.ACTIVE.equals(s.lifecycle())
            && lines.stream().anyMatch(l -> l.coveredQty().compareTo(l.deliveredQty()) > 0);
        boolean canRecord = recordable;
        // vctx.scope() is requireInvoiceCorrector's rule: a grant holder, or account inside its scope.
        boolean canEditTotal = invoiced && vctx.scope() && vctx.active() && !recordedMoney(r);
        if (memo.invoiceIssuance == null) {
            memo.invoiceIssuance = rounds.invoiceVoids(r.ticketId());
        }
        RoundBuyer buyer = roundBuyer(r, s, memo);
        return new RoundDto(r.id(), r.roundNo(), r.status(), r.quotationId(), r.quotationNumber(), r.note(),
            r.returnReasonCodes(), r.returnReasonText(), r.requestedByName(), r.sentAt(), r.forwardedByName(),
            r.forwardedAt(), invoice, lines,
            warehouse ? rounds.files(r.id()).stream().filter(f -> !AttachType.PAYMENT_PROOF.equals(f.kind())).toList() : rounds.files(r.id()),
            r.untickedDocs(),
            new ViewerDto(editable, editable, warehouse && (DeliveryRequestDtos.SENT.equals(r.status()) || uncheckedOutside(r)), canIssue,
                canRecord, invoiced && vctx.scope() && voidBlock == null, invoiced && vctx.scope() ? voidBlock : null,
                null, canEditTotal, canEditTotal && rounds.invoiceSlipPending(r.id(), r.invoiceNumber())),
            buyer.name(), warehouse ? null : buyer.taxId(), warehouse ? null : buyer.branch(), buyer.fromDeal(), rounds.tripPlan(r.id()),
            r.requestedDate(), r.customerPickup(), handover(r, invoiced), memo.invoiceIssuance,
            draft || editable ? laterAfter(r, s, lines) : laterQty(r.ticketId()),
            values == null || warehouse || draft || DeliveryRequestDtos.RETURNED.equals(r.status()) ? null
                : values.expected(r.ticketId(), r.id()).orElse(null),
            warehouse ? null : r.invoiceCustomerId(), warehouse ? null : r.invoiceCustomerSource(),
            // Feedback #119 (owner, 2026-12-08): the warehouse reads the address too; still no tax id, branch or choices.
            buyer.address(), editable ? invoiceNameChoices(r, s) : List.of(),
            r.deliveryAddressSource(), r.deliveryAddress(), r.deliveryMapUrl(), r.deliveryContacts(),
            editable ? rounds.contactChoices(r.ticketId(), r.id()) : List.of(), r.plannedShipDate(),
            r.shipStatus(), r.shipRemark(), !draft && memo.planner, !draft && memo.planner, r.correctionCount(),
            r.customerCode(), r.customerCodeName(), r.customerCodeSetByName(), r.customerCodeSetAt(),
            codeEdit(canWrite || memo.statusWriter, memo.planner, memo.codeCreator, draft),
            codeEdit(canWrite || memo.statusWriter, memo.planner, memo.codeCreator, draft) && (memo.planner || memo.codeCreator),
            r.invoicedOutside(), r.warehouseCheckedAt());
    }

    /** The ONE rule for who may pick, change or clear a round's รหัสลูกค้า (spec 0022), in any status: the job's delivery
     * writers ({@link TicketService#canWriteDeliveryRounds}: owner/keyer, CEO, Sales Support), the warehouse manager
     * ({@link WarehouseStaff#isPlanner}) and Sales Support. The warehouse never touches a draft. Creating a register code
     * is the warehouse manager's and Sales Support's only. */
    private static boolean codeEdit(boolean writer, boolean warehouseManager, boolean salesSupport, boolean draft) {
        return writer || salesSupport || (warehouseManager && !draft);
    }

    /** A pickup says when and who; a delivered round says only the day (its recipient stays off the round list). */
    private DeliveryRequestDtos.HandoverDto handover(DeliveryRequestRepository.Row r, boolean invoiced) {
        if (!r.customerPickup() && !invoiced) return null;
        var last = rounds.handover(r.id());
        return r.customerPickup() || last == null ? last : new DeliveryRequestDtos.HandoverDto(last.on(), null);
    }

    // ── รหัสลูกค้า (spec 0022) ──────────────────────────────────────────────────────────────────────────────────

    private static final int CODE_MATCH_LIMIT = 20;

    private record CodeRights(boolean edit, boolean create) {}

    private CodeRights codeRights(DeliveryRequestRepository.Row round, TicketSummaryDto s, UserPrincipal actor) {
        boolean manager = WarehouseStaff.isPlanner(actor, employees);
        boolean support = employees.canManageAllSalesDocuments(actor);
        boolean writer = !WarehouseStaff.is(actor) && ticketService.canWriteDeliveryRounds(s, actor);
        boolean edit = codeEdit(writer, manager, support, DeliveryRequestDtos.DRAFT.equals(round.status()));
        return new CodeRights(edit, edit && (manager || support));
    }

    private CodeRights requireCodeEdit(DeliveryRequestRepository.Row round, TicketSummaryDto s, UserPrincipal actor) {
        CodeRights rights = codeRights(round, s, actor);
        if (!rights.edit()) {
            throw new ApiException(HttpStatus.FORBIDDEN, FORBIDDEN);
        }
        return rights;
    }

    /** Null for blank (clears); else the register's own spelling of the code, or a 400 when it is not there. */
    private String resolveCustomerCode(String raw) {
        if (raw == null || raw.isBlank()) {
            return null;
        }
        return rounds.registerCode(raw.trim()).map(DeliveryRequestDtos.RegisterCodeDto::code)
            .orElseThrow(() -> new ApiException(HttpStatus.BAD_REQUEST, "ไม่พบรหัสลูกค้า " + raw.trim() + " ในทะเบียน"));
    }

    /** Send and create draft never fail on a code: blank or not in the register gives null (ignored). */
    private String lenientCustomerCode(String raw) {
        return raw == null || raw.isBlank() ? null : rounds.registerCode(raw.trim()).map(DeliveryRequestDtos.RegisterCodeDto::code).orElse(null);
    }

    /** Memo for the sales writer's own responses: carries the Sales Support right to create a code. */
    private Memo writeMemo(UserPrincipal actor) {
        Memo memo = new Memo();
        memo.codeCreator = employees.canManageAllSalesDocuments(actor);
        return memo;
    }

    /** Stores {@code code} (null clears) and writes one history row, unless nothing changes. */
    private void applyCustomerCode(DeliveryRequestRepository.Row round, long ticketId, String code, UserPrincipal actor) {
        if (java.util.Objects.equals(round.customerCode(), code)) {
            if (code == null && round.customerCodeSetAt() == null) {
                // Cleared on purpose while nothing was set: remember it, so the send form does not suggest a code again.
                rounds.setCustomerCode(round.id(), null, actor.id());
            }
            return;
        }
        rounds.setCustomerCode(round.id(), code, actor.id());
        tickets.addEvent(ticketId, actor.id(), actor.name(), TicketEventKind.DELIVERY_CUSTOMER_CODE_SET, null, null,
            "คำขอส่งของ ครั้งที่ " + round.roundNo() + " · รหัสลูกค้า " + (round.customerCode() == null ? "ไม่ระบุ" : round.customerCode())
                + " → " + (code == null ? "ไม่ระบุ" : code));
    }

    /** The round as this actor reads it, right after a รหัสลูกค้า write. */
    private RoundDto roundAfterCodeWrite(long rid, TicketSummaryDto s, UserPrincipal actor) {
        boolean warehouse = WarehouseStaff.is(actor);
        boolean grant = holdsGrant(actor);
        Memo memo = memoFor(actor);
        memo.codeCreator = employees.canManageAllSalesDocuments(actor);
        return toDto(rounds.findById(rid).orElseThrow(), s, !warehouse && ticketService.canWriteDeliveryRounds(s, actor),
            warehouse, grant, voidCtx(s.id(), grant), memo);
    }

    /** Picks, changes or (null/blank) clears a round's รหัสลูกค้า, in any status. Never required by any other step. */
    @Transactional
    public RoundDto setCustomerCode(long rid, String raw, UserPrincipal actor) {
        var peek = rounds.findById(rid).orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "ไม่พบคำขอส่งของที่ขอ"));
        TicketSummaryDto s = summary(peek.ticketId());
        requireCodeEdit(peek, s, actor);
        String code = resolveCustomerCode(raw);
        tickets.lockTicketForUpdate(peek.ticketId());
        applyCustomerCode(rounds.findById(rid).orElseThrow(), peek.ticketId(), code, actor);
        return roundAfterCodeWrite(rid, s, actor);
    }

    /** Adds a code to the register (warehouse manager and Sales Support only) and, with {@code apply}, sets it on the round. */
    @Transactional
    public DeliveryRequestDtos.CreatedCustomerCode createCustomerCode(long rid, DeliveryRequestDtos.CreateCustomerCodeRequest req,
                                                                      UserPrincipal actor) {
        var peek = rounds.findById(rid).orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "ไม่พบคำขอส่งของที่ขอ"));
        TicketSummaryDto s = summary(peek.ticketId());
        if (!requireCodeEdit(peek, s, actor).create()) {
            throw new ApiException(HttpStatus.FORBIDDEN, "เฉพาะผู้จัดการคลังหรือ Sales Support ที่สร้างรหัสลูกค้าใหม่ได้");
        }
        String code = req == null ? null : blankToNull(req.code());
        String name = req == null ? null : blankToNull(req.name());
        String taxId = req == null ? null : blankToNull(req.taxId());
        String branch = req == null ? null : blankToNull(req.branch());
        if (code == null) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "กรุณาระบุรหัสลูกค้า");
        }
        if (name == null) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "กรุณาระบุชื่อตามทะเบียนบัญชี");
        }
        if (code.length() > 20 || name.length() > 200 || (taxId != null && taxId.length() > 20)
                || (branch != null && branch.length() > 100)) {
            throw new ApiException(HttpStatus.BAD_REQUEST,
                "รหัสลูกค้ายาวได้ไม่เกิน 20 ตัวอักษร ชื่อไม่เกิน 200 เลขผู้เสียภาษีไม่เกิน 20 และสาขาไม่เกิน 100");
        }
        rounds.lockRegister();
        var existing = rounds.registerCode(code);
        if (existing.isPresent()) {
            throw new ApiException(HttpStatus.CONFLICT, "รหัส " + existing.get().code() + " มีอยู่แล้ว เลือกจากรายการแทน");
        }
        rounds.insertRegisterCode(code, name, taxId, branch, actor.id());
        if (Boolean.TRUE.equals(req.apply())) {
            tickets.lockTicketForUpdate(peek.ticketId());
            applyCustomerCode(rounds.findById(rid).orElseThrow(), peek.ticketId(), code, actor);
        }
        return new DeliveryRequestDtos.CreatedCustomerCode(new DeliveryRequestDtos.RegisterCodeDto(code, name, taxId, branch),
            roundAfterCodeWrite(rid, s, actor));
    }

    /** The picker's lists (for those who may edit the code): the codes this customer used on other rounds first, then
     * register matches by code, name or tax id ({@code q}), or with no query the register rows that share the buyer's tax
     * id or the first word of its name. */
    public DeliveryRequestDtos.CustomerCodeOptions customerCodeOptions(long rid, String q, UserPrincipal actor) {
        var round = rounds.findById(rid).orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "ไม่พบคำขอส่งของที่ขอ"));
        TicketSummaryDto s = summary(round.ticketId());
        CodeRights rights = requireCodeEdit(round, s, actor);
        String text = q == null || q.isBlank() ? null : q.trim();
        var used = rounds.usedCodes(rid, text == null ? null : "%" + DeliveryRequestRepository.escapeLike(text) + "%");
        Set<String> usedCodes = used.stream().map(DeliveryRequestDtos.UsedCodeDto::code).collect(java.util.stream.Collectors.toSet());
        RoundBuyer buyer = roundBuyer(round, s, new Memo());
        String name = buyer.name() != null ? buyer.name() : s.customerName();
        var matches = rounds.registerMatches(text, firstNameWord(name), buyer.taxId(), CODE_MATCH_LIMIT + usedCodes.size())
            .stream().filter(m -> !usedCodes.contains(m.code())).limit(CODE_MATCH_LIMIT).toList();
        return new DeliveryRequestDtos.CustomerCodeOptions(rounds.suggestedCode(rid), used, matches, rights.create());
    }

    /** The first word of a company name once the legal form (บริษัท, จำกัด, หจก., Co., Ltd. ...) is taken out; null when
     * nothing of two letters or more is left. */
    static String firstNameWord(String name) {
        if (name == null) {
            return null;
        }
        String core = name.replaceAll("(?iu)ห้างหุ้นส่วนจำกัด|ห้างหุ้นส่วนสามัญ|บริษัท|จำกัด|\\(มหาชน\\)|มหาชน|\\(ประเทศไทย\\)|หจก\\.?|บจก\\.?|บมจ\\.?"
            + "|\\bco\\b\\.?,?|\\bltd\\b\\.?|\\bcompany\\b|\\blimited\\b|\\bpublic\\b", " ").trim();
        String first = core.isEmpty() ? "" : core.split("\\s+")[0];
        return first.length() < 2 ? null : first;
    }

    /** Pieces of the order no sent round covers. */
    public BigDecimal laterQty(long ticketId) {
        return rounds.coverage(ticketId, 0).stream().map(DeliveryRequestRepository.Coverage::remaining)
            .reduce(BigDecimal.ZERO, BigDecimal::add);
    }

    /** What this round's picks would leave for later. */
    private BigDecimal laterAfter(DeliveryRequestRepository.Row r, TicketSummaryDto s, List<LineDto> lines) {
        return lines.stream().map(l -> l.remainingQty().subtract(l.coveredQty()).max(BigDecimal.ZERO))
            .reduce(BigDecimal.ZERO, BigDecimal::add);
    }

    /**
     * What a list needs to say whether an INVOICED round may be voided, computed once per list (no per-round query). All
     * must hold: no delivery recorded against the round; it is the order's most recently CONFIRMED invoice (invoiced_at,
     * then id); no receipt of any source was recorded after it (its own receipt, if any, is the ticket's newest; with no
     * receipt of its own, none is newer than the confirmation); no Express import row is settled against its receipt.
     * Other rounds being open does not matter.
     */
    private record VoidCtx(boolean scope, DeliveryRequestRepository.Row latest, Set<Long> delivered, Long newestReceiptId,
                           Instant newestReceiptAt, Set<Long> settled, boolean paidInFull, boolean active) {
        static final VoidCtx NONE = new VoidCtx(false, null, Set.of(), null, null, Set.of(), false, false);

        /** null when the round may be voided, else the Thai reason it cannot. */
        String blocked(DeliveryRequestRepository.Row r) {
            if (!DeliveryRequestDtos.INVOICED.equals(r.status())) {
                return "คำขอนี้ไม่ได้อยู่ในสถานะออกใบกำกับแล้ว";
            }
            if (!active) {
                return "งานนี้ไม่ได้เปิดอยู่ จึงยกเลิกใบกำกับไม่ได้";
            }
            if (delivered.contains(r.id())) {
                return "บันทึกการส่งของของคำขอนี้แล้ว ยกเลิกใบกำกับไม่ได้";
            }
            if (latest != null && latest.id() != r.id()) {
                return "ยกเลิกได้เฉพาะใบกำกับที่ยืนยันล่าสุดของออเดอร์ ให้ยกเลิกใบกำกับของคำขอส่งของ ครั้งที่ " + latest.roundNo() + " ก่อน";
            }
            // confirmFinalPayment with nothing outstanding writes no receipt, so the receipt test below cannot see it.
            if (paidInFull) {
                return "งานนี้ยืนยันรับชำระครบแล้ว ให้ฝ่ายบัญชีปรับยอดแทน";
            }
            boolean later = r.receiptId() != null ? !r.receiptId().equals(newestReceiptId)
                : newestReceiptAt != null && r.invoicedAt() != null && newestReceiptAt.isAfter(r.invoicedAt());
            if (later) {
                return "มีการบันทึกรับเงินหลังใบกำกับนี้แล้ว ให้ฝ่ายบัญชีปรับยอด";
            }
            if (r.receiptId() != null && settled.contains(r.receiptId())) {
                return "ยกเลิกใบกำกับนี้ไม่ได้ เพราะมีการจับคู่รายการชำระเงินจาก Express กับเงินก้อนนี้แล้ว ให้ฝ่ายบัญชีปรับยอดแทน";
            }
            return null;
        }
    }

    private VoidCtx voidCtx(long ticketId, boolean scope) {
        if (!scope) {
            return VoidCtx.NONE;
        }
        var ts = summary(ticketId);
        boolean paidInFull = "FULLY_PAID".equals(ts.paymentStatus()) || "CLOSED_PAID".equals(ts.salesStage());
        var newest = rounds.newestReceipt(ticketId);
        Long newestId = newest == null ? null : ((Number) newest.get("receipt_id")).longValue();
        Instant newestAt = newest == null ? null : ((java.sql.Timestamp) newest.get("created_at")).toInstant();
        return new VoidCtx(true, rounds.latestConfirmed(ticketId).orElse(null), rounds.deliveredRoundIds(ticketId),
            newestId, newestAt, rounds.receiptsSettledByImportRows(ticketId), paidInFull,
            DealLifecycle.ACTIVE.equals(ts.lifecycle()));
    }

    /** One sent round's tax invoice name; {@code customerId} is null when the name is not tied to a customer row. */
    public record RoundName(String label, String name, Long customerId) {}

    /** Every round past DRAFT with a name under {@link #roundBuyer}, oldest first (the finance page's name list,
     * spec 0014). No access check: the caller has already admitted the reader to the job. */
    public List<RoundName> roundNames(TicketSummaryDto s) {
        Memo memo = new Memo();
        return rounds.findByTicket(s.id()).stream()
            .filter(r -> !DeliveryRequestDtos.DRAFT.equals(r.status()))
            .sorted(java.util.Comparator.comparingInt(DeliveryRequestRepository.Row::roundNo))
            .flatMap(r -> {
                String name = roundBuyer(r, s, memo).name();
                if (name == null) return java.util.stream.Stream.<RoundName>empty(); // sent back, no pick yet
                Long customerId = r.invoiceCustomerId();
                if (customerId == null && !DeliveryRequestDtos.INVOICED.equals(r.status())) {
                    customerId = depositNotices.quotationBuyerCustomerId(s, r.quotationNumber());
                }
                String label = r.invoiceNumber() != null ? r.invoiceNumber() : "คำขอส่งของ ครั้งที่ " + r.roundNo();
                return java.util.stream.Stream.of(new RoundName(label, name, customerId));
            })
            .toList();
    }

    /** The round's buyer, for the warehouse trip lists and notices. */
    public String buyerNameOfRound(long rid) {
        var round = rounds.findById(rid).orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "ไม่พบคำขอส่งของที่ขอ"));
        return buyerName(round, summary(round.ticketId()));
    }

    /** {@link #roundBuyer}'s name. An editable round with no pick has none, so a list or bell about it names the
     * quotation's buyer rather than nothing. */
    private String buyerName(DeliveryRequestRepository.Row r, TicketSummaryDto s) {
        String name = roundBuyer(r, s, new Memo()).name();
        return name != null ? name : depositNotices.quotationBuyer(s, r.quotationNumber()).name();
    }

    private OrderRef orderRef(TicketSummaryDto s) {
        boolean addOn = "ADD_ON".equals(s.childKind());
        int orderNo = 1;
        if (addOn && s.code().contains("-")) {
            try {
                orderNo = Integer.parseInt(s.code().substring(s.code().lastIndexOf('-') + 1));
            } catch (NumberFormatException ignored) {
                // an unexpected code shape keeps order 1
            }
        }
        return new OrderRef(s.id(), s.code(), displayCode(s), orderNo, s.customerName(), s.projectName(),
            addOn ? s.parentCode() : null, s.createdByName(), tickets.isPrePortal(s.id()), unconfirmed(s), asksPreDeposit(s));
    }

    /**
     * An old or pre-portal deal whose order the first send will confirm. Any lines it has are preliminary (the confirm
     * replaces them), so the sheet asks for the deposit exactly when {@code send} requires it.
     */
    /** The ONE rule for "this send asks for the deposit paid before the portal": a live deal not yet confirmed in the
     * portal (see {@link #isOldDeal}) that is not already pre-portal. {@code send} and the order block both read it. */
    private boolean asksPreDeposit(TicketSummaryDto s) {
        return DealLifecycle.ACTIVE.equals(s.lifecycle())
            && isOldDeal(s) && !tickets.isPrePortal(s.id());
    }

    /** An old deal from before the portal, read from the facts and never the stage: no payment status and no promotion event. */
    private boolean isOldDeal(TicketSummaryDto s) {
        return s.paymentStatus() == null && !tickets.hasPromotionFromQuotationEvent(s.id());
    }

    private boolean unconfirmed(TicketSummaryDto s) {
        boolean old = tickets.isPrePortal(s.id()) || isOldDeal(s);
        return old && DealLifecycle.ACTIVE.equals(s.lifecycle()) && !tickets.hasPromotionFromQuotationEvent(s.id())
            && !rounds.isConfirmedPricingOrder(s.id());
    }

    private String displayCode(TicketSummaryDto s) {
        return "ADD_ON".equals(s.childKind()) ? s.code() : s.code() + "-1";
    }

    /** Only the unique invoice-number index means "already confirmed elsewhere"; any other violation is re-thrown by the caller. */
    private static boolean isInvoiceNumberViolation(org.springframework.dao.DataIntegrityViolationException e) {
        Throwable cause = e.getMostSpecificCause();
        String msg = cause != null ? cause.getMessage() : null;
        return msg != null && msg.contains("ux_delivery_request_invoice_number");
    }
}
