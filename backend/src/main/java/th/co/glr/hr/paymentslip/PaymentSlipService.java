package th.co.glr.hr.paymentslip;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;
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
import th.co.glr.hr.auth.MoneyRecorder;
import th.co.glr.hr.auth.UserPrincipal;
import th.co.glr.hr.common.ApiException;
import th.co.glr.hr.common.ThaiText;
import th.co.glr.hr.customer.CustomerDto;
import th.co.glr.hr.customer.CustomerPrintRule;
import th.co.glr.hr.customer.CustomerRepository;
import th.co.glr.hr.deliveryrequest.DeliveryRequestDtos;
import th.co.glr.hr.deliveryrequest.DeliveryRequestRepository;
import th.co.glr.hr.deliveryrequest.InvoiceNameChoices;
import th.co.glr.hr.deposit.DepositNoticeService;
import th.co.glr.hr.notification.NotificationRepository;
import th.co.glr.hr.ticket.DealLifecycle;
import th.co.glr.hr.ticket.DealOwnership;
import th.co.glr.hr.ticket.PaymentTrack;
import th.co.glr.hr.ticket.TicketEventKind;
import th.co.glr.hr.ticket.TicketRepository;
import th.co.glr.hr.ticket.TicketSummaryDto;

/**
 * Spec 0006: the sales side sends the customer's payment slip, account confirms money only from it. This class never
 * records money; {@code FinanceDealService} consumes a waiting slip in the same transaction as the receipt.
 * Any sales user may send for any deal (owner ruling 2026-12-03) without gaining any access to that deal.
 */
@Service
public class PaymentSlipService {
    private static final Set<String> SALES = Set.of("sales", "sales_manager");
    private static final Set<String> READERS = Set.of("sales", "sales_manager", "account", "ceo");
    private static final Set<String> FILE_TYPES = Set.of("image/jpeg", "image/png", "application/pdf");

    private final PaymentSlipRepository slips;
    private final TicketRepository tickets;
    private final DepositNoticeService depositNotices;
    private final DeliveryRequestRepository rounds;
    private final CustomerRepository customers;
    private final AttachmentRepository attachments;
    private final FileStorageService files;
    private final NotificationRepository notifications;
    private final EmployeeAuthRepository employees;
    private final AuditService audit;

    public PaymentSlipService(PaymentSlipRepository slips, TicketRepository tickets,
                              DepositNoticeService depositNotices, DeliveryRequestRepository rounds,
                              CustomerRepository customers, AttachmentRepository attachments,
                              FileStorageService files, NotificationRepository notifications,
                              EmployeeAuthRepository employees, AuditService audit) {
        this.slips = slips;
        this.tickets = tickets;
        this.depositNotices = depositNotices;
        this.rounds = rounds;
        this.customers = customers;
        this.attachments = attachments;
        this.files = files;
        this.notifications = notifications;
        this.employees = employees;
        this.audit = audit;
    }

    public List<PaymentSlipDto.OpenDeal> openDeals(String q, UserPrincipal actor) {
        require(actor, SALES);
        // ponytail: one summary + payable read per hit, capped at 20; fold into SQL if the search feels slow.
        return slips.openDealIds(q == null ? "" : q.trim()).stream().map(id -> {
            TicketSummaryDto s = tickets.findSummaryById(id).orElseThrow();
            return new PaymentSlipDto.OpenDeal(id, s.code(), s.customerName(), s.projectName(), amountDue(s));
        }).toList();
    }

    /** The unpaid deposit notice's total while the deposit is awaited, else what the deal still owes. */
    private BigDecimal amountDue(TicketSummaryDto s) {
        if (PaymentTrack.DEPOSIT_NOTICE_ISSUED.equals(s.paymentStatus())) {
            BigDecimal notice = tickets.latestIssuedDepositNotice(s.id()).map(n -> n.totalPayable()).orElse(null);
            if (notice != null) {
                return notice;
            }
        }
        BigDecimal payable = tickets.payableAmount(s.id());
        BigDecimal paid = tickets.sumPaid(s.id());
        if (payable == null) {
            return null;
        }
        return payable.subtract(paid == null ? BigDecimal.ZERO : paid).max(BigDecimal.ZERO);
    }

    /** What the sender says the money is and, for a deposit, whose AI it is (spec 0038). */
    public record Kind(String moneyKind, Long aiCustomerId, String aiCustomerSource, String aiAddress, String aiBranch,
                       MultipartFile addressFile) {}

    private static final String DEPOSIT = "DEPOSIT";
    private static final String BALANCE = "BALANCE";

    /** Who the AI could be issued to on this job, for whoever may send or correct a slip. */
    public PaymentSlipDto.AiCustomers aiCustomers(long ticketId, UserPrincipal actor) {
        if (!MoneyRecorder.is(actor, tickets::holdsTaxInvoiceGrant)) {
            requireSender(ticketId, actor);
        }
        TicketSummaryDto s = requireTicket(ticketId);
        PaymentSlipDto returned = slips.latestReturned(ticketId).filter(x -> x.moneyKind() != null).orElse(null);
        PaymentSlipDto.AiName last = returned == null ? null : returned.ai();
        return new PaymentSlipDto.AiCustomers(choices(s, last),
            returned == null ? null : new PaymentSlipDto.AiStart(returned.moneyKind(),
                last == null ? null : last.customerId(), last == null ? null : last.source()),
            DealEntryAccess.canEnterDeal(actor, employees));
    }

    /** The job's own names (the delivery request's rule), plus {@code also}: a customer a slip of this job already names. */
    private List<PaymentSlipDto.AiChoice> choices(TicketSummaryDto s, PaymentSlipDto.AiName also) {
        Map<Long, String> ids = new java.util.LinkedHashMap<>();
        InvoiceNameChoices.of(rounds, depositNotices, s,
                rounds.approvedQuotations(s.id()).stream().map(q -> q.number()).toList(), -1L)
            .forEach(c -> ids.put(c.customerId(), c.source()));
        List<PaymentSlipDto.AiChoice> out = new java.util.ArrayList<>();
        ids.forEach((id, source) -> customers.findById(id).ifPresent(c -> out.add(choice(c, source))));
        if (also != null && out.stream().noneMatch(c -> c.customerId() == also.customerId() && c.source().equals(also.source()))) {
            out.removeIf(c -> c.customerId() == also.customerId());
            customers.findById(also.customerId()).ifPresent(c -> out.add(choice(c, also.source())));
        }
        return out;
    }

    private static PaymentSlipDto.AiChoice choice(CustomerDto c, String source) {
        return new PaymentSlipDto.AiChoice(c.id(), c.name(), blankToNull(c.taxId()), printedBranch(c), blankToNull(c.address()), source);
    }

    /** The print rule's branch, except that a real branch code is kept even with no tax id (the tax id is optional here). */
    private static String printedBranch(CustomerDto c) {
        String printed = CustomerPrintRule.branch(c.branch(), c.taxId());
        String stored = blankToNull(c.branch());
        return printed != null || stored == null || CustomerPrintRule.HEAD_OFFICE.equals(stored) ? printed : stored;
    }

    /**
     * Checks the kind and, for a deposit, the customer and address, then stores the address file and fills an empty
     * customer address. Null for a balance. {@code current}: the slip being corrected, whose customer and file may stay.
     * Every refusal comes before anything is written.
     */
    private PaymentSlipDto.AiName resolveAi(Kind kind, TicketSummaryDto s, PaymentSlipDto.AiName current, UserPrincipal actor) {
        if (!DEPOSIT.equals(kind.moneyKind()) && !BALANCE.equals(kind.moneyKind())) {
            throw bad("เลือกประเภทการรับเงินก่อน");
        }
        if (BALANCE.equals(kind.moneyKind())) {
            return null;
        }
        Long customerId = kind.aiCustomerId();
        String source = kind.aiCustomerSource();
        if (customerId == null) {
            throw bad("เลือกลูกค้าที่จะออก AI");
        }
        if (source == null || !DeliveryRequestDtos.PICK_SOURCES.contains(source)) {
            throw bad("ที่มาของลูกค้าไม่ถูกต้อง");
        }
        CustomerDto c = customers.findById(customerId).orElseThrow(() -> bad("ไม่พบลูกค้าที่เลือก"));
        boolean same = current != null && current.customerId() == customerId;
        if (!DealEntryAccess.canEnterDeal(actor, employees) && !(same && current.source().equals(source))
            && choices(s, slips.latestReturned(s.id()).map(PaymentSlipDto::ai).orElse(null)).stream()
                .noneMatch(x -> x.customerId() == customerId && x.source().equals(source))) {
            throw new ApiException(HttpStatus.FORBIDDEN, "เลือกได้เฉพาะชื่อในรายการที่ระบบเสนอ");
        }
        String address = blankToNull(c.address());
        String branch = printedBranch(c);
        String typed = address == null ? blankToNull(kind.aiAddress()) : null;
        boolean newFile = kind.addressFile() != null && !kind.addressFile().isEmpty();
        Long keptFile = same && !newFile && typed == null ? current.addressAttachmentId() : null;
        if (address == null && typed == null && !newFile && keptFile == null) {
            throw bad("ลูกค้านี้ยังไม่มีที่อยู่ พิมพ์ที่อยู่หรือแนบไฟล์ที่อยู่");
        }
        if (typed != null) {
            if (typed.length() > 2000) {
                throw bad("ที่อยู่ยาวเกิน 2000 ตัวอักษร");
            }
            branch = blankToNull(kind.aiBranch()) == null ? CustomerPrintRule.HEAD_OFFICE : kind.aiBranch().trim();
            if (!CustomerPrintRule.HEAD_OFFICE.equals(branch) && !branch.matches("\\d{5}")) {
                throw bad("สาขาต้องเป็นสำนักงานใหญ่ หรือรหัสสาขา 5 หลัก");
            }
        }
        Long fileId = keptFile;
        String fileName = keptFile == null ? null : current.addressFileName();
        String mimeType = keptFile == null ? null : current.addressMimeType();
        if (newFile) {
            FileStorageService.StoredFile stored = files.store("payment-slips", s.id(), kind.addressFile(), FILE_TYPES);
            files.deleteOnRollback(stored);
            fileId = attachments.save(s.id(), null, stored.fileName(), stored.filePath(), stored.mimeType(),
                stored.fileSize(), "PAYMENT_SLIP_ADDRESS", actor.id()).id();
            fileName = stored.fileName();
            mimeType = stored.mimeType();
        }
        if (typed != null) {
            customers.fillAddress(customerId, typed, branch);
            address = typed;
        }
        return new PaymentSlipDto.AiName(customerId, source, c.name(), blankToNull(c.taxId()), branch, address,
            fileId, fileName, mimeType);
    }

    /**
     * Spec 0038 AC-8: corrects what the money is and who the AI is issued to. The sender while it waits, a money recorder
     * while it waits or once confirmed. It never moves money.
     */
    @Transactional
    public PaymentSlipDto changeKind(long id, Kind kind, UserPrincipal actor) {
        requireReader(actor);
        tickets.lockTicketForUpdate(requireSlip(id).ticketId());
        PaymentSlipDto slip = requireSlip(id);
        boolean sender = slip.submittedById() == actor.id();
        boolean recorder = MoneyRecorder.is(actor, tickets::holdsTaxInvoiceGrant);
        if (!sender && !recorder) {
            throw forbidden();
        }
        if (!"PENDING".equals(slip.status()) && !(recorder && "CONFIRMED".equals(slip.status()))) {
            throw new ApiException(HttpStatus.CONFLICT, "แก้ประเภทสลิปนี้ไม่ได้แล้ว กรุณาโหลดใหม่");
        }
        if (DEPOSIT.equals(kind.moneyKind()) && slip.sourceInvoiceNumber() != null) {
            throw bad("สลิปนี้มาจากใบกำกับภาษี จึงเป็น IV ค่าสินค้า");
        }
        PaymentSlipDto.AiName ai = resolveAi(kind, requireTicket(slip.ticketId()), slip.ai(), actor);
        // A waiting slip corrected to IV stands for its sent-back invoice, as if sent as IV. A confirmed one keeps its link:
        // its money is already recorded.
        String stands = BALANCE.equals(kind.moneyKind()) && "PENDING".equals(slip.status()) && slip.sourceInvoiceNumber() == null
            ? slips.returnedInvoiceNumber(slip.ticketId(), id) : null;
        if (slips.changeKind(id, kind.moneyKind(), ai, stands) == 0) {
            throw new ApiException(HttpStatus.CONFLICT, "แก้ประเภทสลิปนี้ไม่ได้แล้ว กรุณาโหลดใหม่");
        }
        audit.record(actor, "PAYMENT_SLIP_KIND_CHANGED", "payment_slip", id,
            kindAudit(slip.moneyKind(), slip.ai(), slip.sourceInvoiceNumber()),
            kindAudit(kind.moneyKind(), ai, stands != null ? stands : slip.sourceInvoiceNumber()));
        return requireSlip(id);
    }

    private static Map<String, Object> kindAudit(String moneyKind, PaymentSlipDto.AiName ai, String invoiceNumber) {
        Map<String, Object> out = new java.util.LinkedHashMap<>();
        out.put("moneyKind", moneyKind);
        out.put("ai", ai);
        out.put("sourceInvoiceNumber", invoiceNumber);
        return out;
    }

    private void requireSender(long ticketId, UserPrincipal actor) {
        if (actor != null && "account".equals(actor.role())) {
            if (!tickets.isInAccountScope(ticketId)) {
                throw forbidden();
            }
            return;
        }
        require(actor, SALES);
    }

    @Transactional
    public PaymentSlipDto submit(long ticketId, MultipartFile file, BigDecimal amount, LocalDate transferDate,
                                 String note, String invoiceNumber, Kind kind, UserPrincipal actor) {
        boolean account = "account".equals(actor.role());
        if (!account) {
            require(actor, SALES);
        }
        tickets.lockTicketForUpdate(ticketId); // the same ticket lock the invoice confirm takes
        TicketSummaryDto s = requireTicket(ticketId);
        requireSender(ticketId, actor);
        if (!DealLifecycle.ACTIVE.equals(s.lifecycle()) || "cancelled".equals(s.status())) {
            throw new ApiException(HttpStatus.CONFLICT, "งานนี้ไม่ได้อยู่ในสถานะใช้งาน จึงแนบสลิปไม่ได้");
        }
        BigDecimal value = validAmount(amount);
        if (transferDate == null || transferDate.isAfter(LocalDate.now(ZoneId.of("Asia/Bangkok")))) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "วันที่โอนต้องไม่เป็นวันในอนาคต");
        }
        if (note != null && note.length() > 500) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "หมายเหตุยาวเกิน 500 ตัวอักษร");
        }
        String invoice = invoiceNumber == null ? "" : invoiceNumber.trim();
        if (!invoice.isEmpty() && !slips.isLiveInvoice(ticketId, invoice)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ไม่พบใบกำกับภาษีนี้ในงาน");
        }
        // an invoice's slip is for goods
        Kind said = invoice.isEmpty() ? kind : new Kind(BALANCE, null, null, null, null, null);
        FileStorageService.StoredFile stored = files.store("payment-slips", ticketId, file, FILE_TYPES);
        files.deleteOnRollback(stored);
        PaymentSlipDto.AiName ai = resolveAi(said, s, null, actor);
        // A slip attached from an invoice stands for it; one that replaces a sent-back invoice slip does too,
        // so confirming it marks the invoice paid.
        String stands = !invoice.isEmpty() ? invoice
            : BALANCE.equals(said.moneyKind()) ? slips.returnedInvoiceNumber(ticketId, Long.MAX_VALUE) : null;
        return create(s, stored, value, transferDate, note, actor, !account, stands, said.moneyKind(), ai);
    }

    private static BigDecimal validAmount(BigDecimal amount) {
        BigDecimal value = amount == null ? BigDecimal.ZERO : amount.setScale(2, RoundingMode.HALF_UP);
        if (value.signum() <= 0 || value.precision() - value.scale() > 12) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "กรอกยอดเงินในสลิปให้ถูกต้อง");
        }
        return value;
    }

    /** The display note of a slip made from a tax invoice confirm (the slip is matched by source_invoice_number, not this). */
    public static String invoiceNote(String invoiceNumber) {
        return "จากใบกำกับภาษี " + invoiceNumber;
    }

    public boolean hasPending(long ticketId) {
        return slips.hasPending(ticketId);
    }

    /** Voiding the invoice: a waiting slip made from it is withdrawn; one account already confirmed blocks the void. */
    public void withdrawForVoidedInvoice(long ticketId, String invoiceNumber, UserPrincipal actor) {
        if (slips.hasConfirmedForInvoice(ticketId, invoiceNumber)) {
            throw new ApiException(HttpStatus.CONFLICT,
                "ฝ่ายบัญชียืนยันรับเงินจากสลิปของใบกำกับนี้แล้ว ยกเลิกใบกำกับไม่ได้ ให้ฝ่ายบัญชีปรับยอดแทน");
        }
        slips.withdrawPendingForInvoice(ticketId, invoiceNumber, actor.id());
    }

    /**
     * The invoice total was corrected: its WAITING slip takes {@code amount} (the new total capped at what is unpaid), or is
     * withdrawn when nothing is left to collect. A confirmed slip is never touched. No role check: the caller has required it.
     */
    public void followInvoiceTotal(long ticketId, String invoiceNumber, BigDecimal amount, UserPrincipal actor) {
        if (amount.signum() <= 0) {
            slips.withdrawPendingForInvoice(ticketId, invoiceNumber, actor.id());
            return;
        }
        for (PaymentSlipDto slip : slips.list(ticketId, "PENDING", null)) {
            if (invoiceNumber.equals(slip.sourceInvoiceNumber())
                && slips.changeAmount(slip, amount, actor.id(), "RECORDER", false) > 0) {
                audit.record(actor, "PAYMENT_SLIP_AMOUNT_EDITED", "payment_slip", slip.id(),
                    Map.of("amount", slip.amount()), Map.of("amount", amount));
            }
        }
    }

    /**
     * A tax invoice confirm marked paid: the round's proof file, copied, becomes a waiting slip. No role check, because
     * the issuer is a per person grant; the caller has required it, and has validated the deal, amount and date.
     */
    @Transactional
    public PaymentSlipDto submitFromInvoice(long ticketId, long proofAttachmentId, BigDecimal amount,
                                            LocalDate transferDate, String note, String invoiceNumber,
                                            UserPrincipal actor) {
        TicketSummaryDto s = requireTicket(ticketId);
        var proof = attachments.findById(proofAttachmentId).orElseThrow();
        // The proof was checked on upload by DeliveryRequestService#attachPaymentProof; accept exactly what it accepts.
        if (!th.co.glr.hr.deliveryrequest.DeliveryRequestService.ALLOWED_MIME.contains(proof.mimeType())) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ไฟล์สลิปไม่รองรับ");
        }
        byte[] bytes;
        try {
            bytes = files.readDiskBytes(attachments.findFilePathById(proofAttachmentId));
        } catch (java.io.IOException e) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "อ่านไฟล์สลิปไม่ได้ กรุณาแนบใหม่");
        }
        // A copy: voiding the invoice deletes the round's proof, and a sent slip keeps its file.
        FileStorageService.StoredFile stored = files.storeBytes("payment-slips", ticketId, proof.fileName(), proof.mimeType(), bytes);
        files.deleteOnRollback(stored);
        return create(s, stored, amount, transferDate, note, actor, true, invoiceNumber, BALANCE, null);
    }

    private PaymentSlipDto create(TicketSummaryDto s, FileStorageService.StoredFile stored, BigDecimal value,
                                  LocalDate transferDate, String note, UserPrincipal actor, boolean tellAccount,
                                  String sourceInvoiceNumber, String moneyKind, PaymentSlipDto.AiName ai) {
        long ticketId = s.id();
        long attachmentId = attachments.save(ticketId, null, stored.fileName(), stored.filePath(), stored.mimeType(),
            stored.fileSize(), "PAYMENT_SLIP", actor.id()).id();
        long id = slips.insert(ticketId, attachmentId, value, transferDate,
            note == null || note.isBlank() ? null : note.trim(), actor.id(), sourceInvoiceNumber, moneyKind, ai);
        audit.record(actor, "PAYMENT_SLIP_SENT", "payment_slip", id, null,
            Map.of("ticketId", ticketId, "amount", value, "moneyKind", moneyKind));
        if (tellAccount) {
            notifications.notifyByRoleAtLink("account", TicketEventKind.PAYMENT_SLIP_SENT,
                actor.name() + " ส่งสลิป " + ThaiText.money(value) + " บาท ขอให้ยืนยันรับเงิน\n"
                    + s.code() + " · " + s.customerName(),
                "/finance/deals/" + ticketId);
        }
        return slips.find(id).orElseThrow();
    }

    public List<PaymentSlipDto> list(Long ticketId, String status, UserPrincipal actor) {
        requireReader(actor);
        return slips.list(ticketId, status, ownOnly(actor));
    }

    public List<PaymentSlipDto.MissingReceipt> missing(UserPrincipal actor) {
        require(actor, Set.of("sales", "sales_manager", "account"));
        return slips.missing();
    }

    /** The slip behind a file download: refused as if absent when the caller cannot see it. */
    public PaymentSlipDto requireReadable(long id, UserPrincipal actor) {
        requireReader(actor);
        PaymentSlipDto slip = requireSlip(id);
        Long ownOnly = ownOnly(actor);
        if (ownOnly != null && slip.submittedById() != ownOnly
            && !DealOwnership.isOwnerOrKeyer(requireTicket(slip.ticketId()), ownOnly)) {
            throw new ApiException(HttpStatus.NOT_FOUND, "ไม่พบสลิป");
        }
        return slip;
    }

    /** Null = the caller sees every slip asked for; else only their own reach. */
    private Long ownOnly(UserPrincipal actor) {
        if (!"sales".equals(actor.role()) || employees.canManageAllSalesDocuments(actor)
            || MoneyRecorder.is(actor, tickets::holdsTaxInvoiceGrant)) {
            return null;
        }
        return actor.id();
    }

    public String filePath(long attachmentId) {
        return attachments.findFilePathById(attachmentId);
    }

    @Transactional
    public PaymentSlipDto sendBack(long id, String reason, UserPrincipal actor) {
        requireMoneyRecorder(actor);
        String why = reason == null ? "" : reason.trim();
        if (why.isEmpty() || why.length() > 500) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ระบุเหตุผลที่ส่งกลับ (ไม่เกิน 500 ตัวอักษร)");
        }
        PaymentSlipDto slip = requireSlip(id);
        decide(slip, "RETURNED", actor, why, null);
        TicketSummaryDto s = requireTicket(slip.ticketId());
        String message = ("account".equals(actor.role()) ? "ฝ่ายบัญชี" : actor.name() + " ") + "ส่งสลิป " + ThaiText.money(slip.amount()) + " บาท กลับ: " + why + "\n"
            + s.code() + " · " + s.customerName() + "\nสิ่งที่ต้องทำต่อ: ส่งสลิปใหม่";
        java.util.Set<Long> to = new java.util.LinkedHashSet<>(List.of(slip.submittedById(), s.createdById()));
        to.remove(actor.id());
        to.forEach(employeeId -> notifications.notifyEmployeeAtLink(employeeId, TicketEventKind.PAYMENT_SLIP_RETURNED,
            message, "/payment-slips"));
        return requireSlip(id);
    }

    @Transactional
    public PaymentSlipDto withdraw(long id, UserPrincipal actor) {
        require(actor, READERS);
        PaymentSlipDto slip = requireSlip(id);
        if (slip.submittedById() != actor.id()) {
            throw forbidden();
        }
        decide(slip, "WITHDRAWN", actor, null, null);
        return requireSlip(id);
    }

    /**
     * Corrects the amount shown on a slip. The sender may while it waits, comes back, or is confirmed; a money recorder
     * only once it is confirmed. It never changes the money: the receipt stays as accounting confirmed it, so a slip that
     * no longer matches its receipt shows as a mismatch. Every change is logged with who, when, old and new.
     */
    @Transactional
    public PaymentSlipDto editAmount(long id, BigDecimal amount, UserPrincipal actor) {
        requireReader(actor);
        tickets.lockTicketForUpdate(requireSlip(id).ticketId());
        PaymentSlipDto slip = requireSlip(id); // read again under the lock: a confirm may have just moved it
        boolean sender = slip.submittedById() == actor.id();
        boolean recorder = MoneyRecorder.is(actor, tickets::holdsTaxInvoiceGrant);
        if (!sender && !recorder) {
            throw forbidden();
        }
        boolean open = "PENDING".equals(slip.status()) || "RETURNED".equals(slip.status());
        if (!"CONFIRMED".equals(slip.status()) && !(open && sender)) {
            throw new ApiException(HttpStatus.CONFLICT, open
                ? "สลิปนี้ยังรอยืนยัน ให้ผู้ส่งแก้ยอด หรือยืนยันตามยอดที่รับจริง"
                : "แก้ยอดสลิปนี้ไม่ได้แล้ว กรุณาโหลดใหม่");
        }
        BigDecimal value = validAmount(amount);
        if (slips.changeAmount(slip, value, actor.id(), sender ? "SENDER" : "RECORDER", false) == 0) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ยอดเท่าเดิม ไม่มีอะไรต้องแก้");
        }
        audit.record(actor, "PAYMENT_SLIP_AMOUNT_EDITED", "payment_slip", id,
            Map.of("amount", slip.amount()), Map.of("amount", value));
        return requireSlip(id);
    }

    /** The money is already on the deal (Express, tax invoice, before this rule): attach the slip, record nothing. */
    @Transactional
    public PaymentSlipDto link(long id, Long receiptId, UserPrincipal actor) {
        requireMoneyRecorder(actor);
        PaymentSlipDto slip = requireSlip(id);
        if (receiptId == null || !slips.isIncomingReceipt(slip.ticketId(), receiptId)) {
            throw new ApiException(HttpStatus.CONFLICT, "ไม่พบรายการรับเงินนี้ในงาน");
        }
        tickets.lockTicketForUpdate(slip.ticketId());
        decide(slip, "CONFIRMED", actor, null, receiptId);
        return requireSlip(id);
    }

    private void decide(PaymentSlipDto slip, String status, UserPrincipal actor, String reason, Long receiptId) {
        if (slips.decide(slip.id(), status, actor.id(), reason, receiptId) == 0) {
            throw new ApiException(HttpStatus.CONFLICT, "สลิปนี้ไม่ได้รอยืนยันแล้ว กรุณาโหลดใหม่");
        }
        audit.record(actor, "PAYMENT_SLIP_" + status, "payment_slip", slip.id(),
            Map.of("status", slip.status()), receiptId == null
                ? Map.of("status", status) : Map.of("status", status, "receiptId", receiptId));
    }

    private PaymentSlipDto requireSlip(long id) {
        return slips.find(id).orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "ไม่พบสลิป"));
    }

    private TicketSummaryDto requireTicket(long ticketId) {
        return tickets.findSummaryById(ticketId)
            .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "ไม่พบงานนี้"));
    }

    private void requireMoneyRecorder(UserPrincipal actor) {
        if (!MoneyRecorder.is(actor, tickets::holdsTaxInvoiceGrant)) {
            throw forbidden();
        }
    }

    private void requireReader(UserPrincipal actor) {
        if (actor == null || !READERS.contains(actor.role()) && !MoneyRecorder.is(actor, tickets::holdsTaxInvoiceGrant)) {
            throw forbidden();
        }
    }

    private static void require(UserPrincipal actor, Set<String> roles) {
        if (actor == null || !roles.contains(actor.role())) {
            throw forbidden();
        }
    }

    private static ApiException bad(String message) {
        return new ApiException(HttpStatus.BAD_REQUEST, message);
    }

    private static String blankToNull(String v) {
        return v == null || v.isBlank() ? null : v.trim();
    }

    private static ApiException forbidden() {
        return new ApiException(HttpStatus.FORBIDDEN, "ไม่มีสิทธิ์เข้าถึงรายการนี้");
    }
}
