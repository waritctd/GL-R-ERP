package th.co.glr.hr.goodsloan;

import static th.co.glr.hr.goodsloan.WarehousePapers.bad;
import static th.co.glr.hr.goodsloan.WarehousePapers.blank;
import static th.co.glr.hr.goodsloan.WarehousePapers.checkNumber;
import static th.co.glr.hr.goodsloan.WarehousePapers.clean;
import static th.co.glr.hr.goodsloan.WarehousePapers.conflict;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.TreeMap;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;
import th.co.glr.hr.auth.UserPrincipal;
import th.co.glr.hr.common.ApiException;
import th.co.glr.hr.goodsloan.GoodsLoanDtos.LoanDto;
import th.co.glr.hr.goodsloan.GoodsReturnDtos.LineInput;
import th.co.glr.hr.goodsloan.GoodsReturnDtos.ReturnDto;
import th.co.glr.hr.goodsloan.GoodsReturnDtos.ReturnRequest;
import th.co.glr.hr.goodsloan.GoodsReturnDtos.ReturnSaved;
import th.co.glr.hr.goodsloan.WarehousePapers.Reader;
import th.co.glr.hr.stock.StockEventCommand;
import th.co.glr.hr.stock.StockEventType;
import th.co.glr.hr.stock.StockLedger;

/**
 * ใบรับคืนสินค้า (spec 0032): goods that came back, on a loan or without one. Good pieces raise the stock through the ledger;
 * damaged ones count as returned and do not. It handles goods only: no invoice, payment or credit note changes here.
 */
@Service
public class GoodsReturnService {
    private static final Map<String, String> SOURCE_NAMES = Map.of(GoodsReturnDtos.PILE, "รับคืนจากกองคืน",
        GoodsReturnDtos.CUSTOMER, "รับคืนจากลูกค้า");

    private final GoodsReturnRepository repo;
    private final GoodsLoanRepository loans;
    private final GoodsLoanService loanService;
    private final WarehousePapers papers;
    private final StockLedger ledger;
    private final TransactionTemplate tx;

    public GoodsReturnService(GoodsReturnRepository repo, GoodsLoanRepository loans, GoodsLoanService loanService, WarehousePapers papers,
                              StockLedger ledger, PlatformTransactionManager transactionManager) {
        this.repo = repo;
        this.loans = loans;
        this.loanService = loanService;
        this.papers = papers;
        this.ledger = ledger;
        this.tx = new TransactionTemplate(transactionManager);
    }

    @Transactional(readOnly = true)
    public GoodsReturnDtos.Page list(String q, Long loanId, Long ticketId, LocalDate from, LocalDate to, Integer page, Integer size,
                                     UserPrincipal actor) {
        return repo.list(q, loanId, ticketId, from, to, WarehousePapers.pageNo(page), WarehousePapers.pageSize(size),
            papers.requireReader(actor));
    }

    @Transactional(readOnly = true)
    public ReturnDto get(long id, UserPrincipal actor) {
        return repo.find(id, papers.requireReader(actor), papers.isManager(actor))
            .orElseThrow(() -> repo.exists(id) ? WarehousePapers.forbidden() : notFound());
    }

    /** Issues the paper and puts the good pieces into stock. Sending the same form again gives the first paper back. */
    public ReturnSaved issue(ReturnRequest in, UserPrincipal actor) {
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

    private ReturnSaved again(GoodsLoanRepository.Sent sent, String hash, UserPrincipal actor) {
        if (!sent.requestHash().equals(hash)) {
            throw conflict("ฟอร์มนี้ออกใบรับคืนไปแล้ว เปิดฟอร์มใหม่เพื่อออกอีกใบ");
        }
        return saved(sent.id(), actor);
    }

    private ReturnSaved saved(long id, UserPrincipal actor) {
        ReturnDto g = get(id, actor);
        LoanDto loan = g.loanId() == null ? null : loanService.get(g.loanId(), actor);
        return new ReturnSaved(g, loan, papers.warnings(g.stockPlaceId(),
            g.lines().stream().map(GoodsReturnDtos.Line::stockModelId).filter(Objects::nonNull).distinct().toList()));
    }

    private ReturnSaved write(ReturnRequest in, String hash, UserPrincipal actor) {
        if (GoodsReturnDtos.LOAN.equals(in.source())) {
            if (in.loanId() == null) {
                throw bad("เลือกใบยืม");
            }
            var locked = loans.lock(in.loanId()).orElseThrow(GoodsLoanService::notFound);
            // The first sending may have been saved while this one waited for the lock, and may have closed the loan.
            var sent = repo.findByClientKey(in.clientKey());
            if (sent.isPresent()) {
                return again(sent.get(), hash, actor);
            }
            GoodsLoanService.requireOut(locked, "รับคืน");
            return save(fromLoan(in, locked, actor), hash, actor);
        }
        if (!SOURCE_NAMES.containsKey(String.valueOf(in.source()))) {
            throw bad("เลือกว่ารับคืนจากไหน");
        }
        return save(withoutLoan(in), hash, actor);
    }

    /** Everything but the quantities, the reasons, the date, the place and the note comes from the loan, not from the form. */
    private ReturnRequest fromLoan(ReturnRequest in, GoodsLoanRepository.Locked locked, UserPrincipal actor) {
        LoanDto loan = loans.find(locked.id(), new Reader(true, actor.id()), WarehousePapers.today()).orElseThrow(GoodsLoanService::notFound);
        // The loan's own place may have been closed while the goods were out: they can still come back to it.
        papers.requirePlace(in.stockPlaceId(), in.stockPlaceId() != null && in.stockPlaceId() == loan.stockPlaceId());
        LocalDate on = returnedOn(in);
        if (on.isBefore(loan.loanedOn())) {
            throw bad("วันที่รับคืนต้องไม่ก่อนวันที่ยืม");
        }
        Map<Long, GoodsLoanDtos.Line> open = new HashMap<>();
        loan.lines().forEach(l -> open.put(l.id(), l));
        List<LineInput> lines = new ArrayList<>();
        List<LineInput> sent = WarehousePapers.requireLines(in.lines());
        for (int i = 0; i < sent.size(); i++) {
            LineInput l = sent.get(i);
            String where = "รายการที่ " + (i + 1) + ": ";
            var lent = l.goodsLoanLineId() == null ? null : open.remove(l.goodsLoanLineId());
            if (lent == null) {
                throw bad(where + "ไม่ใช่รายการของใบยืมนี้ หรือใส่ซ้ำ");
            }
            LineInput checked = checked(where, l, lent.stockModelId(), lent.itemCode(), lent.description());
            if (checked.qtyGood().add(checked.qtyDamaged()).compareTo(lent.qtyOut()) > 0) {
                throw conflict(where + "คืนได้ไม่เกินยอดที่ค้างอยู่ " + lent.qtyOut().stripTrailingZeros().toPlainString() + " แผ่น");
            }
            lines.add(checked);
        }
        return new ReturnRequest(in.clientKey(), in.source(), loan.id(), loan.ticketId(), loan.customerCode(), loan.holderName(),
            loan.address(), loan.contactName(), clean(in.returnedByName()), in.stockPlaceId(), on, clean(in.note()), lines);
    }

    private ReturnRequest withoutLoan(ReturnRequest in) {
        boolean customer = GoodsReturnDtos.CUSTOMER.equals(in.source());
        if (in.loanId() != null) {
            throw bad("ใบรับคืนที่ไม่มีใบยืม อ้างใบยืมไม่ได้");
        }
        if (customer && blank(in.customerName())) {
            throw bad("ใส่ชื่อลูกค้า");
        }
        Long ticketId = customer ? in.ticketId() : null;
        papers.requireOpenJob(ticketId, false);
        papers.requirePlace(in.stockPlaceId(), false);
        List<LineInput> lines = new ArrayList<>();
        List<LineInput> sent = WarehousePapers.requireLines(in.lines());
        for (int i = 0; i < sent.size(); i++) {
            LineInput l = sent.get(i);
            String where = "รายการที่ " + (i + 1) + ": ";
            String code = clean(l.itemCode());
            String description = clean(l.description());
            if (l.stockModelId() != null) {
                var model = papers.requireModel(l.stockModelId());
                code = model.code();
                description = description == null ? model.name() : description;
            }
            if (description == null) {
                throw bad(where + "ใส่รายละเอียดสินค้า");
            }
            LineInput checked = checked(where, l, l.stockModelId(), code, description);
            lines.add(new LineInput(null, checked.stockModelId(), checked.itemCode(), checked.description(), checked.qtyGood(),
                checked.qtyDamaged(), checked.reason()));
        }
        return new ReturnRequest(in.clientKey(), in.source(), null, ticketId, clean(in.customerCode()), clean(in.customerName()),
            clean(in.address()), clean(in.contactName()), clean(in.returnedByName()), in.stockPlaceId(), returnedOn(in),
            clean(in.note()), lines);
    }

    private static LocalDate returnedOn(ReturnRequest in) {
        LocalDate today = WarehousePapers.today();
        LocalDate on = in.returnedOn() == null ? today : in.returnedOn();
        if (on.isAfter(today)) {
            throw bad("วันที่รับคืนต้องไม่เป็นวันในอนาคต");
        }
        return on;
    }

    private static LineInput checked(String where, LineInput l, Long modelId, String code, String description) {
        BigDecimal good = l.qtyGood() == null ? BigDecimal.ZERO : l.qtyGood();
        BigDecimal damaged = l.qtyDamaged() == null ? BigDecimal.ZERO : l.qtyDamaged();
        checkNumber(where + "จำนวนสภาพดี", good, WarehousePapers.MAX_QTY, 2);
        checkNumber(where + "จำนวนชำรุด", damaged, WarehousePapers.MAX_QTY, 2);
        if (good.add(damaged).signum() == 0) {
            throw bad(where + "จำนวนต้องมากกว่า 0");
        }
        if (blank(l.reason())) {
            throw bad(where + "ใส่เนื่องจาก");
        }
        return new LineInput(l.goodsLoanLineId(), modelId, code, description, good, damaged, l.reason().trim());
    }

    private ReturnSaved save(ReturnRequest r, String hash, UserPrincipal actor) {
        String number = papers.nextDocNumber("GT");
        long id = repo.insert(number, hash, r, actor.id());
        Map<Long, BigDecimal> good = new TreeMap<>();
        for (int i = 0; i < r.lines().size(); i++) {
            LineInput l = r.lines().get(i);
            repo.insertLine(id, i + 1, l);
            if (GoodsReturnRepository.movesStock(l)) {
                good.merge(l.stockModelId(), l.qtyGood(), BigDecimal::add);
            }
        }
        if (!good.isEmpty()) {
            boolean loan = r.loanId() != null;
            var lines = good.entrySet().stream().map(e -> new StockEventCommand.Line(e.getKey(), r.stockPlaceId(), e.getValue())).toList();
            repo.setStockEvent(id, ledger.post(new StockEventCommand(loan ? StockEventType.LOAN_RETURN : StockEventType.RETURN,
                r.returnedOn(), loan ? "ใบรับคืน " + number : reason(r), "RETURN", id, "return:" + id + ":issue", actor.id(), lines))
                .stockEventId());
        }
        return saved(id, actor);
    }

    /** Why stock rose with no loan: where from, the paper's note, then the lines' own reasons. */
    private static String reason(ReturnRequest r) {
        List<String> parts = new ArrayList<>(List.of(SOURCE_NAMES.get(r.source())));
        if (r.note() != null) {
            parts.add(r.note());
        }
        r.lines().stream().filter(GoodsReturnRepository::movesStock).map(LineInput::reason).distinct().forEach(parts::add);
        return String.join(" · ", parts);
    }

    /** Takes the good pieces off the stock again; on a loan they are owed again, and a closed loan opens. */
    @Transactional
    public ReturnSaved cancel(long id, String why, UserPrincipal actor) {
        papers.requireManager(actor);
        String reason = WarehousePapers.requireReason(why, "เหตุผลที่ยกเลิก");
        Long loanId = repo.loanOf(id).orElseThrow(GoodsReturnService::notFound).orElse(null);
        if (loanId != null) {
            loans.lock(loanId);
        }
        var paper = repo.lock(id);
        if (GoodsLoanDtos.CANCELLED.equals(paper.status())) {
            throw conflict("ใบรับคืนนี้ยกเลิกไปแล้ว");
        }
        repo.cancel(id, reason, actor.id());
        if (loanId != null) {
            var loan = loans.lock(loanId).orElseThrow(GoodsLoanService::notFound);
            if (GoodsLoanDtos.WRITTEN_OFF.equals(loan.status())) {
                loanService.reopen(loan, "ยกเลิกใบรับคืน " + paper.docNumber() + ": " + reason, actor.id());
            }
        }
        if (paper.stockEventId() != null) {
            ledger.reverse(paper.stockEventId(), "ยกเลิกใบรับคืน " + paper.docNumber() + ": " + reason, "return:" + id + ":cancel",
                actor.id());
        }
        return saved(id, actor);
    }

    private static ApiException notFound() {
        return new ApiException(HttpStatus.NOT_FOUND, "ไม่พบใบรับคืนสินค้า");
    }
}
