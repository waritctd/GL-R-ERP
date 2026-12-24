package th.co.glr.hr.goodsloan;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Component;
import th.co.glr.hr.auth.EmployeeAuthRepository;
import th.co.glr.hr.auth.UserPrincipal;
import th.co.glr.hr.auth.WarehouseStaff;
import th.co.glr.hr.common.ApiException;
import th.co.glr.hr.deliveryrequest.DeliveryRequestService;
import th.co.glr.hr.goodsloan.GoodsLoanDtos.StockWarning;
import tools.jackson.databind.json.JsonMapper;

/** What ใบยืม and ใบรับคืน share: who may write and read, the month's number, the place, the input rules and the stock warning. */
@Component
public class WarehousePapers {
    static final ZoneId BANGKOK = ZoneId.of("Asia/Bangkok");
    static final int PAGE_SIZE = 50;
    static final int MAX_LINES = 100;
    static final BigDecimal MAX_QTY = new BigDecimal("99999.99");
    private static final JsonMapper JSON = JsonMapper.builder().build();

    private final NamedParameterJdbcTemplate jdbc;
    private final DeliveryRequestService deliveries;
    private final EmployeeAuthRepository employees;

    public WarehousePapers(NamedParameterJdbcTemplate jdbc, DeliveryRequestService deliveries, EmployeeAuthRepository employees) {
        this.jdbc = jdbc;
        this.deliveries = deliveries;
        this.employees = employees;
    }

    /** Whose papers: {@code all}, else the ones of the reader's own งาน and the loans they borrowed. */
    record Reader(boolean all, long id) {
        /** The ONE read rule (spec 0032): the lists, the counts, the single page and the file all use it. {@code t} is the paper's
         * ticket, {@code g} the loan (of the return, when the paper is one). */
        static final String SQL = "(:readAll OR t.created_by = :reader OR t.keyed_by = :reader OR g.borrower_id = :reader)";

        MapSqlParameterSource params() {
            return new MapSqlParameterSource("readAll", all).addValue("reader", id);
        }
    }

    Reader requireReader(UserPrincipal actor) {
        if (!"import".equals(actor.role()) && (WarehouseStaff.is(actor) || deliveries.readsEveryRound(actor))) {
            return new Reader(true, actor.id());
        }
        if ("sales".equals(actor.role())) {
            return new Reader(false, actor.id());
        }
        throw forbidden();
    }

    boolean isManager(UserPrincipal actor) {
        return WarehouseStaff.isPlanner(actor, employees);
    }

    void requireManager(UserPrincipal actor) {
        if (!isManager(actor)) {
            throw new ApiException(HttpStatus.FORBIDDEN, "เฉพาะผู้จัดการฝ่ายคลังเท่านั้นที่ทำรายการยืมและรับคืนได้");
        }
    }

    static ApiException forbidden() {
        return new ApiException(HttpStatus.FORBIDDEN, "ไม่มีสิทธิ์เข้าถึงใบยืมและใบรับคืนสินค้า");
    }

    static ApiException bad(String message) {
        return new ApiException(HttpStatus.BAD_REQUEST, message);
    }

    static ApiException conflict(String message) {
        return new ApiException(HttpStatus.CONFLICT, message);
    }

    static LocalDate today() {
        return LocalDate.now(BANGKOK);
    }

    static String yearMonth(LocalDate d) {
        return String.format("%02d%02d", d.getYear() % 100, d.getMonthValue());
    }

    /** The next number of the month of issue, taken atomically: two issuers at once never get the same one. */
    String nextDocNumber(String prefix) {
        String ym = yearMonth(today());
        Integer seq = jdbc.queryForObject("""
            INSERT INTO sales.warehouse_doc_counter AS c (prefix, ym, last_seq) VALUES (:prefix, :ym, 1)
            ON CONFLICT (prefix, ym) DO UPDATE SET last_seq = c.last_seq + 1
            RETURNING last_seq
            """, Map.of("prefix", prefix, "ym", ym), Integer.class);
        return String.format("%s-%s-%04d", prefix, ym, seq);
    }

    GoodsLoanDtos.NextNumber nextNumber(String prefix) {
        requirePrefix(prefix);
        String ym = yearMonth(today());
        int last = jdbc.query("SELECT last_seq FROM sales.warehouse_doc_counter WHERE prefix = :prefix AND ym = :ym",
            Map.of("prefix", prefix, "ym", ym), (rs, n) -> rs.getInt(1)).stream().findFirst().orElse(0);
        return new GoodsLoanDtos.NextNumber(prefix, ym, last + 1);
    }

    /** Only upward, in one statement, so a number already used is never handed out again. */
    GoodsLoanDtos.NextNumber setNext(String prefix, Integer next) {
        requirePrefix(prefix);
        if (next == null || next < 1 || next > 9999) {
            throw bad("เลขที่ต้องอยู่ระหว่าง 1 ถึง 9999");
        }
        String ym = yearMonth(today());
        int changed = jdbc.update("""
            INSERT INTO sales.warehouse_doc_counter AS c (prefix, ym, last_seq) VALUES (:prefix, :ym, :seq)
            ON CONFLICT (prefix, ym) DO UPDATE SET last_seq = :seq WHERE c.last_seq <= :seq
            """, Map.of("prefix", prefix, "ym", ym, "seq", next - 1));
        if (changed == 0) {
            throw conflict("เลขนี้ถูกใช้ไปแล้วในเดือนนี้ ตั้งได้เฉพาะเลขที่สูงกว่าเดิม");
        }
        return new GoodsLoanDtos.NextNumber(prefix, ym, next);
    }

    private static void requirePrefix(String prefix) {
        if (!"GB".equals(prefix) && !"GT".equals(prefix)) {
            throw bad("ประเภทเลขที่เอกสารไม่ถูกต้อง");
        }
    }

    /** A place goods can be lent from or taken back to. {@code archivedAllowed}: goods out on a loan can still come back to it. */
    void requirePlace(Long placeId, boolean archivedAllowed) {
        if (placeId == null) {
            throw bad("เลือกโกดัง");
        }
        var archived = jdbc.query("""
            SELECT archived_at IS NOT NULL FROM sales.stock_place
             WHERE stock_place_id = :id AND kind IN ('WAREHOUSE', 'SHOWROOM')
            """, Map.of("id", placeId), (rs, n) -> rs.getBoolean(1)).stream().findFirst()
            .orElseThrow(() -> bad("เลือกได้เฉพาะโกดังหรือโชว์รูม"));
        if (archived && !archivedAllowed) {
            throw conflict("โกดังนี้ปิดใช้งานแล้ว");
        }
    }

    /** The งาน of a paper must be a live one; a loan is not made for a lost one either. */
    void requireOpenJob(Long ticketId, boolean forLoan) {
        if (ticketId == null) {
            return;
        }
        boolean ok = Boolean.TRUE.equals(jdbc.queryForObject("SELECT EXISTS (SELECT 1 FROM sales.ticket t WHERE t.ticket_id = :id AND "
            + openJobSql(forLoan) + ")", Map.of("id", ticketId), Boolean.class));
        if (!ok) {
            throw conflict("งานนี้ไม่พบหรือปิดไปแล้ว เลือกงานใหม่");
        }
    }

    static String openJobSql(boolean forLoan) {
        return "t.status <> 'cancelled' AND t.lifecycle <> 'CANCELLED'" + (forLoan ? " AND t.lifecycle <> 'CLOSED_LOST'" : "");
    }

    record Model(String code, String name) {}

    /** A stock model as a paper names it: its code (may be empty) and its name with the size. */
    Model requireModel(long modelId) {
        return jdbc.query("""
            SELECT NULLIF(btrim(code), ''), btrim(CONCAT_WS(' ', NULLIF(btrim(name), ''), NULLIF(btrim(size_label), '')))
              FROM sales.stock_model WHERE stock_model_id = :id
            """, Map.of("id", modelId), (rs, n) -> new Model(rs.getString(1), rs.getString(2))).stream().findFirst()
            .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "ไม่พบรุ่นสินค้าในสต็อก"));
    }

    /** The models of a paper that stand below zero at its place now. */
    List<StockWarning> warnings(long placeId, List<Long> modelIds) {
        if (modelIds.isEmpty()) {
            return List.of();
        }
        return jdbc.query("""
            SELECT m.stock_model_id, NULLIF(btrim(m.code), ''), m.name, p.name, o.qty
              FROM sales.stock_on_hand o
              JOIN sales.stock_model m USING (stock_model_id)
              JOIN sales.stock_place p USING (stock_place_id)
             WHERE o.stock_place_id = :place AND o.stock_model_id IN (:models) AND o.qty < 0
             ORDER BY m.code, m.name
            """, Map.of("place", placeId, "models", modelIds), (rs, n) -> new StockWarning(rs.getLong(1), rs.getString(2),
                rs.getString(3), rs.getString(4), rs.getBigDecimal(5)));
    }

    /** Tells a retry of the same form from a form that was changed and sent with the same key. */
    static String hash(Object request) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256")
                .digest(JSON.writeValueAsString(request).getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(digest);
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    static String requireReason(String reason, String what) {
        String why = reason == null ? "" : reason.trim();
        if (why.length() < 5) {
            throw bad("ใส่" + what + " อย่างน้อย 5 ตัวอักษร");
        }
        return why;
    }

    static void checkNumber(String label, BigDecimal v, BigDecimal max, int decimals) {
        if (v == null) {
            return;
        }
        if (v.signum() < 0) {
            throw bad(label + "ติดลบไม่ได้");
        }
        if (v.compareTo(max) > 0) {
            throw bad(label + "ต้องไม่เกิน " + max.stripTrailingZeros().toPlainString());
        }
        if (v.stripTrailingZeros().scale() > decimals) {
            throw bad(label + "ใส่ทศนิยมได้ไม่เกิน " + decimals + " ตำแหน่ง");
        }
    }

    static <T> List<T> requireLines(List<T> lines) {
        if (lines == null || lines.isEmpty()) {
            throw bad("ต้องมีสินค้าอย่างน้อย 1 รายการ");
        }
        if (lines.size() > MAX_LINES) {
            throw bad("ใส่ได้ไม่เกิน " + MAX_LINES + " รายการต่อใบ");
        }
        if (lines.stream().anyMatch(java.util.Objects::isNull)) {
            throw bad("รายการสินค้าไม่ถูกต้อง");
        }
        return lines;
    }

    static String likePattern(String term) {
        return "%" + term.trim().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%";
    }

    static int pageNo(Integer page) {
        return page == null || page < 0 ? 0 : page;
    }

    static int pageSize(Integer size) {
        return size == null || size < 1 ? PAGE_SIZE : Math.min(size, 100);
    }

    static boolean blank(String s) {
        return s == null || s.isBlank();
    }

    static String clean(String s) {
        return blank(s) ? null : s.trim();
    }
}
