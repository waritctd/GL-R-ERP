package th.co.glr.hr.stock;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import th.co.glr.hr.common.ApiException;
import th.co.glr.hr.stock.StockEventCommand.Line;

/**
 * The ONE door through which the application moves stock (spec 0031). Runs inside the caller's own transaction, so the document
 * and its movement are saved together or not at all. The caller checks who may act. Only the opening load
 * (ops/stock-load) writes ledger rows without it.
 */
@Service
public class StockLedger {
    private static final ZoneId BANGKOK = ZoneId.of("Asia/Bangkok");
    private static final BigDecimal MAX_QTY = new BigDecimal("999999999999.99");
    private static final Comparator<Line> LINE_ORDER =
        Comparator.comparingLong(Line::stockModelId).thenComparingLong(Line::stockPlaceId);

    private final StockLedgerRepository repo;

    public StockLedger(StockLedgerRepository repo) {
        this.repo = repo;
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public PostedEvent post(StockEventCommand c) {
        checkShape(c);
        List<Line> lines = c.lines().stream().sorted(LINE_ORDER).toList();
        Set<Long> modelIds = new TreeSet<>();
        lines.forEach(l -> modelIds.add(l.stockModelId()));
        // Lock first, look second: a second sender of the same key waits here and then finds the saved event.
        Map<Long, Boolean> archivedByModel = repo.lockModels(modelIds);
        var existing = repo.findByRequestKey(c.requestKey());
        if (existing.isPresent()) {
            if (existing.get().type() != c.type() || !sameLines(repo.lines(existing.get().id()), lines)) {
                throw keyConflict();
            }
            return new PostedEvent(existing.get().id(), repo.results(existing.get().id()));
        }
        // The last pieces of a model can be out on loan while it is archived: they must be able to come back (AC-16).
        boolean archivedAllowed = c.type() == StockEventType.LOAN_RETURN;
        for (long modelId : modelIds) {
            Boolean archived = archivedByModel.get(modelId);
            if (archived == null) {
                throw new ApiException(HttpStatus.NOT_FOUND, "ไม่พบรุ่นสินค้าในสต็อก");
            }
            if (archived && !archivedAllowed) {
                throw new ApiException(HttpStatus.CONFLICT, "รุ่นสินค้านี้ปิดใช้งานแล้ว");
            }
        }
        checkPlaces(c.type(), lines, archivedAllowed);
        return write(c, null, lines);
    }

    /** Writes the exact opposite of an event, once, also on an archived model or place. A reversal cannot be reversed: write a new event. */
    @Transactional(propagation = Propagation.MANDATORY)
    public PostedEvent reverse(long stockEventId, String reason, String requestKey, long actorId) {
        if (blank(reason)) {
            throw bad("ใส่เหตุผลที่ยกเลิกรายการสต็อก");
        }
        if (blank(requestKey)) {
            throw bad("ไม่มีรหัสกันบันทึกซ้ำ");
        }
        var original = repo.findById(stockEventId)
            .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "ไม่พบรายการสต็อก"));
        List<Line> lines = repo.lines(stockEventId);
        repo.lockModels(new TreeSet<>(lines.stream().map(Line::stockModelId).toList()));
        var existing = repo.findByRequestKey(requestKey);
        if (existing.isPresent()) {
            if (!Long.valueOf(stockEventId).equals(existing.get().reversesEventId())) {
                throw keyConflict();
            }
            return new PostedEvent(existing.get().id(), repo.results(existing.get().id()));
        }
        if (original.type() == StockEventType.REVERSAL) {
            throw new ApiException(HttpStatus.CONFLICT, "รายการนี้เป็นการยกเลิกอยู่แล้ว ยกเลิกซ้ำไม่ได้");
        }
        if (repo.isReversed(stockEventId)) {
            throw new ApiException(HttpStatus.CONFLICT, "รายการสต็อกนี้ถูกยกเลิกไปแล้ว");
        }
        List<Line> opposite = lines.stream()
            .map(l -> new Line(l.stockModelId(), l.stockPlaceId(), l.qtyDelta().negate())).toList();
        return write(new StockEventCommand(StockEventType.REVERSAL, LocalDate.now(BANGKOK), reason, original.sourceType(),
            original.sourceId(), requestKey, actorId, opposite), stockEventId, opposite);
    }

    private PostedEvent write(StockEventCommand c, Long reversesEventId, List<Line> lines) {
        long id;
        try {
            id = repo.insertEvent(c, reversesEventId);
        } catch (DuplicateKeyException e) {
            // The same key arrived at the same moment for other models, so the lock did not line them up.
            throw keyConflict();
        }
        repo.insertLines(id, lines);
        return new PostedEvent(id, repo.results(id));
    }

    private static void checkShape(StockEventCommand c) {
        if (c.type() == null || c.type() == StockEventType.REVERSAL) {
            throw bad("ประเภทรายการสต็อกไม่ถูกต้อง");
        }
        if (c.occurredOn() == null || c.occurredOn().isAfter(LocalDate.now(BANGKOK))) {
            throw bad("วันที่ของรายการสต็อกต้องไม่เป็นวันในอนาคต");
        }
        if (c.type().reasonRequired && blank(c.reason())) {
            throw bad("ใส่เหตุผลของรายการสต็อก");
        }
        if (blank(c.requestKey())) {
            throw bad("ไม่มีรหัสกันบันทึกซ้ำ");
        }
        if ((c.sourceType() == null) != (c.sourceId() == null)) {
            throw bad("เอกสารอ้างอิงของรายการสต็อกไม่ครบ");
        }
        if (c.lines() == null || c.lines().isEmpty()) {
            throw bad("ต้องมีสินค้าอย่างน้อย 1 รายการ");
        }
        Set<List<Long>> seen = new HashSet<>();
        Map<Long, List<BigDecimal>> byModel = new HashMap<>();
        for (Line l : c.lines()) {
            BigDecimal q = l.qtyDelta();
            if (q == null || q.signum() == 0 || q.abs().compareTo(MAX_QTY) > 0) {
                throw bad("จำนวนของรายการสต็อกไม่ถูกต้อง");
            }
            if (q.stripTrailingZeros().scale() > 2) {
                throw bad("จำนวนใส่ทศนิยมได้ไม่เกิน 2 ตำแหน่ง");
            }
            if (!seen.add(List.of(l.stockModelId(), l.stockPlaceId()))) {
                throw bad("รุ่นและที่เก็บเดียวกันซ้ำในรายการเดียว");
            }
            boolean wrongSign = switch (c.type().sign) {
                case PLUS -> q.signum() < 0;
                case MINUS -> q.signum() > 0;
                case EITHER, BALANCED -> false;
            };
            if (wrongSign) {
                throw bad("ทิศทางของจำนวนไม่ตรงกับประเภทรายการสต็อก");
            }
            byModel.computeIfAbsent(l.stockModelId(), k -> new ArrayList<>()).add(q);
        }
        if (c.type().sign == StockEventType.Sign.BALANCED && byModel.values().stream().anyMatch(q ->
                q.size() != 2 || q.stream().reduce(BigDecimal.ZERO, BigDecimal::add).signum() != 0)) {
            throw bad("การโอนต้องออกจากที่หนึ่งและเข้าอีกที่หนึ่งในจำนวนเท่ากัน");
        }
    }

    private void checkPlaces(StockEventType type, List<Line> lines, boolean archivedAllowed) {
        Map<Long, StockLedgerRepository.PlaceRow> places =
            repo.places(new TreeSet<>(lines.stream().map(Line::stockPlaceId).toList()));
        for (Line l : lines) {
            var place = places.get(l.stockPlaceId());
            if (place == null) {
                throw new ApiException(HttpStatus.NOT_FOUND, "ไม่พบที่เก็บสินค้า");
            }
            if (place.archived() && !archivedAllowed) {
                throw new ApiException(HttpStatus.CONFLICT, "ที่เก็บสินค้านี้ปิดใช้งานแล้ว");
            }
            if (type == StockEventType.CONSIGN_SALE && !"SHOP".equals(place.kind())) {
                throw bad("ยอดขายร้านค้าฝากต้องตัดจากร้านค้าเท่านั้น");
            }
        }
    }

    private static boolean sameLines(List<Line> saved, List<Line> sent) {
        if (saved.size() != sent.size()) {
            return false;
        }
        for (int i = 0; i < saved.size(); i++) {
            if (LINE_ORDER.compare(saved.get(i), sent.get(i)) != 0
                    || saved.get(i).qtyDelta().compareTo(sent.get(i).qtyDelta()) != 0) {
                return false;
            }
        }
        return true;
    }

    private static ApiException keyConflict() {
        return new ApiException(HttpStatus.CONFLICT, "รายการสต็อกนี้ถูกบันทึกไปแล้วด้วยข้อมูลอื่น");
    }

    private static ApiException bad(String message) {
        return new ApiException(HttpStatus.BAD_REQUEST, message);
    }

    private static boolean blank(String s) {
        return s == null || s.isBlank();
    }
}
