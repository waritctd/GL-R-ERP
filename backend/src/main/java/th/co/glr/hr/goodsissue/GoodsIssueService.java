package th.co.glr.hr.goodsissue;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import th.co.glr.hr.auth.EmployeeAuthRepository;
import th.co.glr.hr.auth.UserPrincipal;
import th.co.glr.hr.auth.WarehouseStaff;
import th.co.glr.hr.common.ApiException;
import th.co.glr.hr.deliveryrequest.DeliveryContactsJson;
import th.co.glr.hr.deliveryrequest.DeliveryRequestDtos;
import th.co.glr.hr.deliveryrequest.DeliveryRequestService;
import th.co.glr.hr.goodsissue.GoodsIssueDtos.GoodsIssueDto;
import th.co.glr.hr.goodsissue.GoodsIssueDtos.GoodsIssueRequest;
import th.co.glr.hr.goodsissue.GoodsIssueDtos.LineInput;
import th.co.glr.hr.ticket.TicketService;

/**
 * ใบจ่ายสินค้า (spec 0027): a paper the warehouse manager issues, from a job or with none. It is a document only: it never
 * changes delivered quantities, stock, stage, invoice, commission or any queue count. Only the manager issues or cancels;
 * anyone who can already open the job reads the ones of that job; the ones with no job are for warehouse staff and for
 * whoever already sees every delivery. The import role never reads one (it carries selling prices).
 */
@Service
public class GoodsIssueService {
    private static final ZoneId BANGKOK = ZoneId.of("Asia/Bangkok");
    private static final BigDecimal VAT_RATE = new BigDecimal("0.07");
    static final String FORBIDDEN = "ไม่มีสิทธิ์เข้าถึงใบจ่ายสินค้า";
    static final int LIST_LIMIT = 300;

    private final GoodsIssueRepository repo;
    private final TicketService tickets;
    private final DeliveryRequestService deliveries;
    private final EmployeeAuthRepository employees;

    public GoodsIssueService(GoodsIssueRepository repo, TicketService tickets, DeliveryRequestService deliveries,
                             EmployeeAuthRepository employees) {
        this.repo = repo;
        this.tickets = tickets;
        this.deliveries = deliveries;
        this.employees = employees;
    }

    private void requireIssuer(UserPrincipal actor) {
        if (!WarehouseStaff.isPlanner(actor, employees)) {
            throw new ApiException(HttpStatus.FORBIDDEN, "เฉพาะผู้จัดการฝ่ายคลังเท่านั้นที่ออกหรือยกเลิกใบจ่ายสินค้า");
        }
    }

    private boolean readsAll(UserPrincipal actor) {
        return !"import".equals(actor.role()) && (WarehouseStaff.is(actor) || deliveries.readsEveryRound(actor));
    }

    private void requireRead(GoodsIssueDto g, UserPrincipal actor) {
        if ("import".equals(actor.role())) {
            throw new ApiException(HttpStatus.FORBIDDEN, FORBIDDEN);
        }
        if (WarehouseStaff.is(actor)) {
            return;
        }
        if (g.ticketId() == null) {
            if (!deliveries.readsEveryRound(actor)) {
                throw new ApiException(HttpStatus.FORBIDDEN, FORBIDDEN);
            }
            return;
        }
        tickets.requireDealReadAccess(g.ticketId(), actor);
    }

    private GoodsIssueRepository.JobRow usableJob(long requestId) {
        var job = repo.job(requestId).orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "ไม่พบงานนี้"));
        if (DeliveryRequestDtos.DRAFT.equals(job.status()) || DeliveryRequestDtos.RETURNED.equals(job.status())) {
            throw new ApiException(HttpStatus.CONFLICT, "คำขอส่งของนี้ยังไม่ได้ส่งถึงฝ่ายคลัง ออกใบจ่ายไม่ได้");
        }
        if ("CANCELLED".equals(job.shipStatus())) {
            throw new ApiException(HttpStatus.CONFLICT, "คำขอส่งของนี้ยกเลิกแล้ว ออกใบจ่ายไม่ได้");
        }
        return job;
    }

    /** What the form starts from for a job: customer, tax ID, address, contact, QT, salesperson, invoice number, and the ordered
     * quantities at the prices they were sold for. The manager edits all of it before issuing. */
    @Transactional(readOnly = true)
    public GoodsIssueRequest prefill(long requestId, UserPrincipal actor) {
        requireIssuer(actor);
        var job = usableJob(requestId);
        var contacts = DeliveryContactsJson.read(job.contactsJson());
        String contact = contacts.isEmpty() ? null : String.join(" ", List.of(
            nz(contacts.get(0).name()), nz(contacts.get(0).phone())).stream().filter(x -> !x.isBlank()).toList());
        return new GoodsIssueRequest(requestId, job.customerName(), job.customerTaxId(), job.customerAddress(), contact,
            job.ticketCode(), job.quotationNumber(), job.ownerName(), job.invoiceNumber(), "UNSPECIFIED", null, null,
            repo.jobLines(requestId));
    }

    @Transactional
    public GoodsIssueDto issue(GoodsIssueRequest in, UserPrincipal actor) {
        requireIssuer(actor);
        var job = in.deliveryRequestId() == null ? null : usableJob(in.deliveryRequestId());
        if (job != null && blank(in.customerName())) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ใส่ชื่อลูกค้า");
        }
        String terms = in.paymentTerms() == null ? "UNSPECIFIED" : in.paymentTerms();
        if (!List.of("UNSPECIFIED", "CASH", "CREDIT").contains(terms)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "เงื่อนไขการชำระเงินไม่ถูกต้อง");
        }
        Integer days = "CREDIT".equals(terms) ? in.creditDays() : null;
        if ("CREDIT".equals(terms) && (days == null || days < 1 || days > 365)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ใส่จำนวนวันเครดิต (1 ถึง 365 วัน)");
        }
        List<LineInput> lines = in.lines() == null ? List.of() : in.lines();
        if (lines.isEmpty()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ต้องมีสินค้าอย่างน้อย 1 รายการ");
        }
        long priced = lines.stream().filter(l -> l.unitPrice() != null).count();
        if (priced != 0 && priced != lines.size()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ใส่ราคา/หน่วยให้ครบทุกรายการ หรือเว้นว่างทั้งหมด");
        }
        List<LineInput> clean = new ArrayList<>();
        List<BigDecimal> amounts = new ArrayList<>();
        BigDecimal net = BigDecimal.ZERO;
        for (int i = 0; i < lines.size(); i++) {
            LineInput l = lines.get(i);
            String where = "รายการที่ " + (i + 1) + ": ";
            if (blank(l.description())) {
                throw new ApiException(HttpStatus.BAD_REQUEST, where + "ใส่รายละเอียดสินค้า");
            }
            BigDecimal ordered = l.qtyOrdered();
            if (ordered == null || ordered.signum() <= 0) {
                throw new ApiException(HttpStatus.BAD_REQUEST, where + "จำนวนสั่งต้องมากกว่า 0");
            }
            BigDecimal issued = l.qtyIssued() == null ? BigDecimal.ZERO : l.qtyIssued();
            if (issued.signum() < 0 || issued.compareTo(ordered) > 0) {
                throw new ApiException(HttpStatus.BAD_REQUEST, where + "จำนวนจ่ายต้องไม่เกินจำนวนสั่ง");
            }
            if ((l.boxes() != null && l.boxes().signum() < 0) || (l.unitPrice() != null && l.unitPrice().signum() < 0)
                || (l.packPrice() != null && l.packPrice().signum() < 0)) {
                throw new ApiException(HttpStatus.BAD_REQUEST, where + "ตัวเลขติดลบไม่ได้");
            }
            BigDecimal paid = issued.signum() > 0 ? issued : ordered;
            BigDecimal amount = l.unitPrice() == null ? BigDecimal.ZERO.setScale(2)
                : l.unitPrice().multiply(paid).setScale(2, RoundingMode.HALF_UP);
            net = net.add(amount);
            amounts.add(amount);
            clean.add(new LineInput(l.itemId(), nz2(l.itemCode()), l.description().trim(), l.boxes(), ordered, issued,
                l.unitPrice(), l.packPrice(), nz2(l.note())));
        }
        BigDecimal vat = net.multiply(VAT_RATE).setScale(2, RoundingMode.HALF_UP);
        LocalDate today = LocalDate.now(BANGKOK);
        String no = repo.nextDocNumber(yearMonth(today));
        GoodsIssueRequest body = new GoodsIssueRequest(null, nz2(in.customerName()), nz2(in.customerTaxId()), nz2(in.customerAddress()),
            nz2(in.contactName()), nz2(in.projectRef()), nz2(in.qtNumber()), nz2(in.salespersonName()), nz2(in.invoiceNumber()),
            terms, days, nz2(in.note()), clean);
        long id = repo.insert(no, body, job, today, net, vat, net.add(vat), actor.id());
        for (int i = 0; i < clean.size(); i++) {
            repo.insertLine(id, i + 1, clean.get(i), amounts.get(i));
        }
        return repo.find(id).orElseThrow();
    }

    @Transactional(readOnly = true)
    public GoodsIssueDto get(long id, UserPrincipal actor) {
        var g = repo.find(id).orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "ไม่พบใบจ่ายสินค้า"));
        requireRead(g, actor);
        return g;
    }

    /** The history: every ใบจ่าย the reader may open, the cancelled ones included. */
    @Transactional(readOnly = true)
    public GoodsIssueDtos.Page list(String query, String status, Long requestId, UserPrincipal actor) {
        if ("import".equals(actor.role())) {
            throw new ApiException(HttpStatus.FORBIDDEN, FORBIDDEN);
        }
        List<GoodsIssueDtos.Row> rows;
        if (readsAll(actor)) {
            rows = repo.list(query, status, true, true, null, requestId, LIST_LIMIT);
        } else if ("sales".equals(actor.role())) {
            rows = repo.list(query, status, true, false, actor.id(), requestId, LIST_LIMIT);
        } else {
            throw new ApiException(HttpStatus.FORBIDDEN, FORBIDDEN);
        }
        return new GoodsIssueDtos.Page(rows, rows.size());
    }

    @Transactional
    public GoodsIssueDto cancel(long id, String reason, UserPrincipal actor) {
        requireIssuer(actor);
        String why = reason == null ? "" : reason.trim();
        if (why.length() < 5) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ใส่เหตุผลที่ยกเลิก อย่างน้อย 5 ตัวอักษร");
        }
        repo.find(id).orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "ไม่พบใบจ่ายสินค้า"));
        if (!repo.cancel(id, actor.id(), why)) {
            throw new ApiException(HttpStatus.CONFLICT, "ใบจ่ายนี้ยกเลิกไปแล้ว");
        }
        return repo.find(id).orElseThrow();
    }

    /** Sets the number the next ใบจ่าย of this month gets (the first one of the run). Only upward. */
    @Transactional
    public GoodsIssueDtos.NextNumber setNext(Integer next, UserPrincipal actor) {
        requireIssuer(actor);
        String ym = yearMonth(LocalDate.now(BANGKOK));
        if (next == null || next < 1 || next > 9999) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "เลขที่ต้องอยู่ระหว่าง 1 ถึง 9999");
        }
        if (next - 1 < repo.lastSeq(ym)) {
            throw new ApiException(HttpStatus.CONFLICT, "เลขนี้ถูกใช้ไปแล้วในเดือนนี้ ตั้งได้เฉพาะเลขที่สูงกว่าเดิม");
        }
        repo.setNext(ym, next);
        return new GoodsIssueDtos.NextNumber(ym, next);
    }

    @Transactional(readOnly = true)
    public GoodsIssueDtos.NextNumber nextNumber(UserPrincipal actor) {
        requireIssuer(actor);
        String ym = yearMonth(LocalDate.now(BANGKOK));
        return new GoodsIssueDtos.NextNumber(ym, repo.lastSeq(ym) + 1);
    }

    static String yearMonth(LocalDate d) {
        return String.format("%02d%02d", d.getYear() % 100, d.getMonthValue());
    }

    private static boolean blank(String s) {
        return s == null || s.isBlank();
    }

    private static String nz(String s) {
        return s == null ? "" : s.trim();
    }

    private static String nz2(String s) {
        return blank(s) ? null : s.trim();
    }
}
