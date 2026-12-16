package th.co.glr.hr.deliveryrequest;

import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;
import th.co.glr.hr.common.ApiException;

/**
 * The delivery status list (request #141, V286): the eight statuses the code knows (locked) and the ones the warehouse manager
 * adds. Each belongs to a group: QUEUE (the job is still waiting to leave) or DELIVERED (ส่งสินค้าแล้ว). The ONE place a status
 * label or group is read, so a screen, a report, an export, a notice and the history all print the same words.
 */
@Repository
public class ShipStatusCatalog {
    public static final String QUEUE = "QUEUE";
    public static final String DELIVERED_GROUP = "DELIVERED";
    public static final int LABEL_MAX = 40;

    /** {@code used}: some request or history row holds it (so its group is fixed and it can only be hidden). */
    public record Status(String code, String label, String group, boolean system, boolean active, boolean used) {}

    private static final String SELECT = """
        SELECT s.code, s.label_th, s.grp, s.is_system, s.is_active,
               (EXISTS (SELECT 1 FROM sales.delivery_request r WHERE r.ship_status = s.code)
                OR EXISTS (SELECT 1 FROM sales.delivery_request_event e WHERE e.ship_status = s.code)) AS used
          FROM sales.delivery_ship_status s
        """;

    private final NamedParameterJdbcTemplate jdbc;

    public ShipStatusCatalog(NamedParameterJdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    private static Status row(java.sql.ResultSet rs, int n) throws java.sql.SQLException {
        return new Status(rs.getString("code"), rs.getString("label_th"), rs.getString("grp"), rs.getBoolean("is_system"),
            rs.getBoolean("is_active"), rs.getBoolean("used"));
    }

    /** Every status: the system ones in their fixed order, then the added ones oldest first. */
    public List<Status> all() {
        return jdbc.query(SELECT + " ORDER BY s.sort_order, s.created_at, s.code", Map.of(), ShipStatusCatalog::row);
    }

    public Optional<Status> find(String code) {
        if (code == null) {
            return Optional.empty();
        }
        return jdbc.query(SELECT + " WHERE s.code = :c", Map.of("c", code), ShipStatusCatalog::row).stream().findFirst();
    }

    /** The Thai label to print for a code (the code itself when it is somehow unknown). */
    public String label(String code) {
        return find(code).map(Status::label).orElse(code);
    }

    /** True when {@code code} is a status on the delivered side. */
    public boolean isDeliveredGroup(String code) {
        return find(code).map(s -> DELIVERED_GROUP.equals(s.group())).orElse(false);
    }

    private static String cleanLabel(String raw) {
        String label = raw == null ? "" : raw.trim().replaceAll("\\s+", " ");
        if (label.isEmpty()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ระบุชื่อสถานะ");
        }
        if (label.length() > LABEL_MAX) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ชื่อสถานะต้องไม่เกิน " + LABEL_MAX + " ตัวอักษร");
        }
        return label;
    }

    private boolean labelTaken(String label, String exceptCode) {
        return Boolean.TRUE.equals(jdbc.queryForObject(
            "SELECT EXISTS (SELECT 1 FROM sales.delivery_ship_status WHERE lower(btrim(label_th)) = lower(:l) AND code <> :c)",
            Map.of("l", label, "c", exceptCode == null ? "" : exceptCode), Boolean.class));
    }

    public Status add(String rawLabel, String group, long actorId) {
        String label = cleanLabel(rawLabel);
        if (!QUEUE.equals(group) && !DELIVERED_GROUP.equals(group)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "เลือกว่าสถานะนี้อยู่ในคิวรอส่ง หรือส่งสินค้าแล้ว");
        }
        if (labelTaken(label, null)) {
            throw new ApiException(HttpStatus.CONFLICT, "มีสถานะชื่อนี้อยู่แล้ว");
        }
        long n = jdbc.queryForObject("SELECT nextval('sales.delivery_ship_status_own_seq')", Map.of(), Long.class);
        String code = "OWN_" + n;
        jdbc.update("INSERT INTO sales.delivery_ship_status (code, label_th, grp, is_system, created_by) VALUES (:c, :l, :g, FALSE, :by)",
            new MapSqlParameterSource().addValue("c", code).addValue("l", label).addValue("g", group).addValue("by", actorId));
        return find(code).orElseThrow();
    }

    /** Renames or stops/resumes an added status. System statuses are locked (409). The group never changes after use. */
    public Status update(String code, String rawLabel, Boolean active, String group) {
        Status s = find(code).orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "ไม่พบสถานะ"));
        if (s.system()) {
            throw new ApiException(HttpStatus.CONFLICT, "สถานะของระบบแก้ไขไม่ได้");
        }
        if (group != null && !group.equals(s.group())) {
            if (s.used()) {
                throw new ApiException(HttpStatus.CONFLICT, "สถานะนี้ถูกใช้แล้ว เปลี่ยนกลุ่มไม่ได้");
            }
            if (!QUEUE.equals(group) && !DELIVERED_GROUP.equals(group)) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "กลุ่มสถานะไม่ถูกต้อง");
            }
        }
        String label = rawLabel == null ? s.label() : cleanLabel(rawLabel);
        if (!label.equalsIgnoreCase(s.label()) && labelTaken(label, code)) {
            throw new ApiException(HttpStatus.CONFLICT, "มีสถานะชื่อนี้อยู่แล้ว");
        }
        jdbc.update("UPDATE sales.delivery_ship_status SET label_th = :l, is_active = :a, grp = :g WHERE code = :c",
            new MapSqlParameterSource().addValue("l", label).addValue("a", active == null ? s.active() : active)
                .addValue("g", group == null ? s.group() : group).addValue("c", code));
        return find(code).orElseThrow();
    }
}
