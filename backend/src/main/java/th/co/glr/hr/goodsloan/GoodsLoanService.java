package th.co.glr.hr.goodsloan;

import static th.co.glr.hr.goodsloan.WarehousePapers.bad;
import static th.co.glr.hr.goodsloan.WarehousePapers.blank;
import static th.co.glr.hr.goodsloan.WarehousePapers.checkNumber;
import static th.co.glr.hr.goodsloan.WarehousePapers.clean;
import static th.co.glr.hr.goodsloan.WarehousePapers.conflict;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;
import th.co.glr.hr.auth.UserPrincipal;
import th.co.glr.hr.common.ApiException;
import th.co.glr.hr.goodsloan.GoodsLoanDtos.LineInput;
import th.co.glr.hr.goodsloan.GoodsLoanDtos.LoanDto;
import th.co.glr.hr.goodsloan.GoodsLoanDtos.LoanRequest;
import th.co.glr.hr.goodsloan.GoodsLoanDtos.LoanSaved;
import th.co.glr.hr.goodsloan.WarehousePapers.Reader;
import th.co.glr.hr.stock.StockEventCommand;
import th.co.glr.hr.stock.StockEventType;
import th.co.glr.hr.stock.StockLedger;

/**
 * ใบยืมสินค้า (spec 0032): goods lent out, tracked until every piece is back or written off. Only the warehouse manager writes.
 * Issuing takes the goods off the stock through the ledger, in the same transaction as the paper; a place may go below zero,
 * which is said and never refused. Nothing here touches a delivery, invoice, payment, commission or stage.
 */
@Service
public class GoodsLoanService {
    static final int LOAN_DAYS = 7;
    private static final BigDecimal VAT_RATE = new BigDecimal("0.07");
    private static final BigDecimal MAX_PRICE = new BigDecimal("999999.9999");
    private static final BigDecimal MAX_NET = new BigDecimal("900000000000");

    private final GoodsLoanRepository repo;
    private final WarehousePapers papers;
    private final StockLedger ledger;
    private final TransactionTemplate tx;

    public GoodsLoanService(GoodsLoanRepository repo, WarehousePapers papers, StockLedger ledger,
                            PlatformTransactionManager transactionManager) {
        this.repo = repo;
        this.papers = papers;
        this.ledger = ledger;
        this.tx = new TransactionTemplate(transactionManager);
    }

    @Transactional(readOnly = true)
    public GoodsLoanDtos.Page list(String view, String q, Long ticketId, LocalDate from, LocalDate to, Integer page, Integer size,
                                   UserPrincipal actor) {
        Reader reader = papers.requireReader(actor);
        String shown = blank(view) ? "all" : view;
        if (!List.of("out", "overdue", "all").contains(shown)) {
            throw bad("มุมมองไม่ถูกต้อง");
        }
        return repo.list(shown, q, ticketId, from, to, WarehousePapers.pageNo(page), WarehousePapers.pageSize(size), reader,
            WarehousePapers.today());
    }

    @Transactional(readOnly = true)
    public LoanDto get(long id, UserPrincipal actor) {
        return repo.find(id, papers.requireReader(actor), WarehousePapers.today())
            .orElseThrow(() -> repo.exists(id) ? WarehousePapers.forbidden() : notFound());
    }

    /** Issues the paper and takes the goods off the stock. Sending the same form again gives the first paper back. */
    public LoanSaved issue(LoanRequest in, UserPrincipal actor) {
        papers.requireManager(actor);
        if (in.clientKey() == null) {
            throw bad("ไม่มีรหัสกันบันทึกซ้ำ เปิดฟอร์มใหม่แล้วลองอีกครั้ง");
        }
        String hash = WarehousePapers.hash(in);
        try {
            return tx.execute(s -> {
                var sent = repo.findByClientKey(in.clientKey());
                return sent.isPresent() ? again(sent.get(), hash, actor) : write(in, hash, actor);
            });
        } catch (DuplicateKeyException e) {
            // The same form arrived twice at once: this one lost and rolled back, so it answers with the winner's paper.
            return tx.execute(s -> again(repo.findByClientKey(in.clientKey()).orElseThrow(() -> e), hash, actor));
        }
    }

    private LoanSaved again(GoodsLoanRepository.Sent sent, String hash, UserPrincipal actor) {
        if (!sent.requestHash().equals(hash)) {
            throw conflict("ฟอร์มนี้ออกใบยืมไปแล้ว เปิดฟอร์มใหม่เพื่อออกอีกใบ");
        }
        return saved(sent.id(), actor);
    }

    private LoanSaved saved(long id, UserPrincipal actor) {
        LoanDto loan = get(id, actor);
        return new LoanSaved(loan, papers.warnings(loan.stockPlaceId(),
            loan.lines().stream().map(GoodsLoanDtos.Line::stockModelId).filter(Objects::nonNull).toList()));
    }

    private LoanSaved write(LoanRequest in, String hash, UserPrincipal actor) {
        LocalDate today = WarehousePapers.today();
        if (in.borrowerId() == null) {
            throw bad("เลือกพนักงานผู้ยืม");
        }
        String borrower = repo.activeEmployeeName(in.borrowerId()).orElseThrow(() -> bad("ไม่พบพนักงานผู้ยืม"));
        if (in.holderKind() == null || !List.of("CUSTOMER", "SHOP", "INTERNAL").contains(in.holderKind())) {
            throw bad("เลือกว่าของไปอยู่กับใคร");
        }
        if (!"INTERNAL".equals(in.holderKind()) && blank(in.holderName())) {
            throw bad("CUSTOMER".equals(in.holderKind()) ? "ใส่ชื่อลูกค้า" : "ใส่ชื่อร้านค้า");
        }
        papers.requireOpenJob(in.ticketId(), true);
        papers.requirePlace(in.stockPlaceId(), false);
        LocalDate loanedOn = in.loanedOn() == null ? today : in.loanedOn();
        if (loanedOn.isAfter(today)) {
            throw bad("วันที่ยืมต้องไม่เป็นวันในอนาคต");
        }
        LocalDate dueOn = in.dueOn() == null ? loanedOn.plusDays(LOAN_DAYS) : in.dueOn();
        if (dueOn.isBefore(loanedOn) || dueOn.isAfter(loanedOn.plusDays(LOAN_DAYS))) {
            throw bad("กำหนดคืนต้องอยู่ภายใน " + LOAN_DAYS + " วันนับจากวันที่ยืม");
        }
        List<LineInput> lines = WarehousePapers.requireLines(in.lines());
        long priced = lines.stream().filter(l -> l.unitPrice() != null).count();
        if (priced != 0 && priced != lines.size()) {
            throw bad("ใส่ราคา/หน่วยให้ครบทุกรายการ หรือเว้นว่างทั้งหมด");
        }
        List<LineInput> clean = new ArrayList<>();
        List<BigDecimal> amounts = new ArrayList<>();
        List<StockEventCommand.Line> moves = new ArrayList<>();
        Set<Long> models = new HashSet<>();
        BigDecimal net = BigDecimal.ZERO.setScale(2);
        for (int i = 0; i < lines.size(); i++) {
            LineInput l = lines.get(i);
            String where = "รายการที่ " + (i + 1) + ": ";
            String code = clean(l.itemCode());
            String description = clean(l.description());
            if (l.stockModelId() != null) {
                if (!models.add(l.stockModelId())) {
                    throw bad(where + "รุ่นนี้มีในใบแล้ว รวมจำนวนไว้บรรทัดเดียว");
                }
                var model = papers.requireModel(l.stockModelId());
                code = model.code();
                description = description == null ? model.name() : description;
            }
            if (description == null) {
                throw bad(where + "ใส่รายละเอียดสินค้า");
            }
            BigDecimal asked = l.qtyRequested();
            BigDecimal lent = l.qtyLent() == null ? asked : l.qtyLent();
            if (asked == null || asked.signum() <= 0 || lent.signum() <= 0) {
                throw bad(where + "จำนวนต้องมากกว่า 0");
            }
            if (lent.compareTo(asked) > 0) {
                throw bad(where + "จำนวนให้ยืมต้องไม่เกินจำนวนขอยืม");
            }
            checkNumber(where + "จำนวนขอยืม", asked, WarehousePapers.MAX_QTY, 2);
            checkNumber(where + "จำนวนให้ยืม", lent, WarehousePapers.MAX_QTY, 2);
            checkNumber(where + "ราคา/หน่วย", l.unitPrice(), MAX_PRICE, 4);
            BigDecimal amount = l.unitPrice() == null ? BigDecimal.ZERO.setScale(2)
                : l.unitPrice().multiply(lent).setScale(2, RoundingMode.HALF_UP);
            net = net.add(amount);
            amounts.add(amount);
            clean.add(new LineInput(l.stockModelId(), code, description, asked, lent, l.unitPrice(), clean(l.note())));
            if (l.stockModelId() != null) {
                moves.add(new StockEventCommand.Line(l.stockModelId(), in.stockPlaceId(), lent.negate()));
            }
        }
        if (net.compareTo(MAX_NET) > 0) {
            throw bad("ยอดรวมของใบยืมสูงเกินไป ตรวจจำนวนและราคาอีกครั้ง");
        }
        BigDecimal vat = net.multiply(VAT_RATE).setScale(2, RoundingMode.HALF_UP);
        String number = papers.nextDocNumber("GB");
        LoanRequest body = new LoanRequest(in.clientKey(), in.ticketId(), in.borrowerId(), clean(in.borrowerPhone()), in.holderKind(),
            clean(in.customerCode()), clean(in.holderName()), clean(in.address()), clean(in.contactName()), clean(in.qtNumber()),
            clean(in.reference()), in.stockPlaceId(), loanedOn, dueOn, clean(in.note()), clean);
        long id = repo.insert(number, hash, body, borrower, new GoodsLoanRepository.Amounts(net, vat, net.add(vat)), actor.id());
        for (int i = 0; i < clean.size(); i++) {
            repo.insertLine(id, i + 1, clean.get(i), amounts.get(i));
        }
        if (!moves.isEmpty()) {
            repo.setStockEvent(id, ledger.post(new StockEventCommand(StockEventType.LOAN_OUT, loanedOn, "ใบยืม " + number, "LOAN", id,
                "loan:" + id + ":issue", actor.id(), moves)).stockEventId());
        }
        return saved(id, actor);
    }

    // ── after it is issued ─────────────────────────────────────────────────────────────────

    /** Moves the due date, at most 7 days from today each time. Stock and the paper stay as they are. */
    @Transactional
    public LoanDto extend(long id, GoodsLoanDtos.ExtendRequest in, UserPrincipal actor) {
        papers.requireManager(actor);
        var loan = lockOut(id, "ต่อเวลา");
        String reason = WarehousePapers.requireReason(in.reason(), "เหตุผลที่ต่อเวลา");
        LocalDate today = WarehousePapers.today();
        LocalDate due = in.dueOn();
        if (due == null || due.isBefore(today) || due.isAfter(today.plusDays(LOAN_DAYS))) {
            throw bad("กำหนดคืนใหม่ต้องอยู่ภายใน " + LOAN_DAYS + " วันนับจากวันนี้");
        }
        if (!due.isAfter(loan.dueOn())) {
            throw bad("กำหนดคืนใหม่ต้องหลังกำหนดคืนเดิม");
        }
        repo.setDueOn(id, due);
        repo.log(id, "EXTENDED", loan.dueOn(), due, null, null, reason, actor.id());
        return get(id, actor);
    }

    /** Closes what never came back. Its stock went down when it was lent, so nothing moves. */
    @Transactional
    public LoanDto writeOff(long id, GoodsLoanDtos.WriteOffRequest in, UserPrincipal actor) {
        papers.requireManager(actor);
        var loan = lockOut(id, "ปิดยอด");
        if (in.kind() == null || !List.of("LOST", "BOUGHT", "OTHER").contains(in.kind())) {
            throw bad("เลือกว่าทำไมไม่ได้คืน");
        }
        String reason = WarehousePapers.requireReason(in.reason(), "รายละเอียด");
        if (in.expectedOut() == null || in.expectedOut().compareTo(loan.unreturned()) != 0) {
            throw conflict("ยอดค้างคืนเปลี่ยนไปแล้ว เปิดใบยืมใหม่แล้วตรวจอีกครั้ง");
        }
        repo.setStatus(id, GoodsLoanDtos.WRITTEN_OFF);
        repo.log(id, "WRITTEN_OFF", null, null, in.kind(), loan.unreturned(), reason, actor.id());
        return get(id, actor);
    }

    @Transactional
    public LoanDto undoWriteOff(long id, String why, UserPrincipal actor) {
        papers.requireManager(actor);
        var loan = repo.lock(id).orElseThrow(GoodsLoanService::notFound);
        if (!GoodsLoanDtos.WRITTEN_OFF.equals(loan.status())) {
            throw conflict("ใบยืมนี้ไม่ได้ปิดยอดไว้");
        }
        reopen(loan, WarehousePapers.requireReason(why, "เหตุผลที่เปิดยอดกลับ"), actor.id());
        return get(id, actor);
    }

    /** Puts a closed loan back to open; the caller holds its lock. */
    void reopen(GoodsLoanRepository.Locked loan, String reason, long actorId) {
        repo.setStatus(loan.id(), GoodsLoanDtos.ISSUED);
        repo.log(loan.id(), "REOPENED", null, null, null, loan.unreturned(), reason, actorId);
    }

    /** Puts the goods back into stock. The paper stays, marked ยกเลิก, and its number is never used again. */
    @Transactional
    public LoanDto cancel(long id, String why, UserPrincipal actor) {
        papers.requireManager(actor);
        String reason = WarehousePapers.requireReason(why, "เหตุผลที่ยกเลิก");
        var loan = repo.lock(id).orElseThrow(GoodsLoanService::notFound);
        if (GoodsLoanDtos.CANCELLED.equals(loan.status())) {
            throw conflict("ใบยืมนี้ยกเลิกไปแล้ว");
        }
        List<String> returns = repo.activeReturns(id);
        if (!returns.isEmpty()) {
            throw conflict("มีใบรับคืน " + String.join(", ", returns) + " แล้ว ยกเลิกใบรับคืนก่อน");
        }
        if (GoodsLoanDtos.WRITTEN_OFF.equals(loan.status())) {
            throw conflict("ใบยืมนี้ปิดยอดแล้ว เปิดยอดกลับก่อนจึงยกเลิกได้");
        }
        repo.cancel(id, reason, actor.id());
        if (loan.stockEventId() != null) {
            ledger.reverse(loan.stockEventId(), "ยกเลิกใบยืม " + loan.docNumber() + ": " + reason, "loan:" + id + ":cancel", actor.id());
        }
        return get(id, actor);
    }

    /** The loan, locked, with something still out. */
    private GoodsLoanRepository.Locked lockOut(long id, String what) {
        var loan = repo.lock(id).orElseThrow(GoodsLoanService::notFound);
        requireOut(loan, what);
        return loan;
    }

    static void requireOut(GoodsLoanRepository.Locked loan, String what) {
        if (GoodsLoanDtos.CANCELLED.equals(loan.status())) {
            throw conflict("ใบยืมนี้ยกเลิกไปแล้ว " + what + "ไม่ได้");
        }
        if (GoodsLoanDtos.WRITTEN_OFF.equals(loan.status())) {
            throw conflict("ใบยืมนี้ปิดยอดแล้ว เปิดยอดกลับก่อนจึง" + what + "ได้");
        }
        if (loan.unreturned().signum() == 0) {
            throw conflict("ใบยืมนี้คืนครบแล้ว");
        }
    }

    // ── pickers ────────────────────────────────────────────────────────────────────────────

    @Transactional(readOnly = true)
    public List<GoodsLoanDtos.JobChoice> jobs(String q, String use, UserPrincipal actor) {
        papers.requireManager(actor);
        return repo.jobs(q, !"return".equals(use));
    }

    @Transactional(readOnly = true)
    public List<GoodsLoanDtos.BorrowerChoice> borrowers(String q, UserPrincipal actor) {
        papers.requireManager(actor);
        return repo.borrowers(q);
    }

    @Transactional(readOnly = true)
    public List<GoodsLoanDtos.PlaceChoice> places(UserPrincipal actor) {
        papers.requireManager(actor);
        return repo.places();
    }

    @Transactional(readOnly = true)
    public List<GoodsLoanDtos.ModelChoice> models(String q, long placeId, UserPrincipal actor) {
        papers.requireManager(actor);
        return repo.models(q, placeId);
    }

    @Transactional(readOnly = true)
    public GoodsLoanDtos.NextNumber nextNumber(String prefix, UserPrincipal actor) {
        papers.requireManager(actor);
        return papers.nextNumber(prefix);
    }

    @Transactional
    public GoodsLoanDtos.NextNumber setNext(String prefix, Integer next, UserPrincipal actor) {
        papers.requireManager(actor);
        return papers.setNext(prefix, next);
    }

    static ApiException notFound() {
        return new ApiException(HttpStatus.NOT_FOUND, "ไม่พบใบยืมสินค้า");
    }
}
