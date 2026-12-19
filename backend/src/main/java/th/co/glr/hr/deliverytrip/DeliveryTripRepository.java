package th.co.glr.hr.deliverytrip;

import java.math.BigDecimal;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;
import th.co.glr.hr.deliverytrip.DeliveryTripDtos.OutboundItem;
import th.co.glr.hr.deliverytrip.DeliveryTripDtos.RoundItem;
import th.co.glr.hr.deliverytrip.DeliveryTripDtos.Trip;

@Repository
public class DeliveryTripRepository {
    private final NamedParameterJdbcTemplate jdbc;

    public DeliveryTripRepository(NamedParameterJdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /** Who hears about a round's plan. */
    public record Recipients(Long ownerId, Long keyerId, Long requesterId, String displayCode, String customerName) {}

    /** Who is reading the list: {@code wide} readers open every request's page, the rest only their own jobs' (RoundItem#canOpen). */
    public record Viewer(long id, boolean wide) {
        /** The warehouse's own writes: every page opens. */
        public static final Viewer INTERNAL = new Viewer(-1, true);
    }

    private static MapSqlParameterSource viewerParams(Viewer v) {
        return new MapSqlParameterSource().addValue("wide", v.wide()).addValue("viewer", v.id());
    }

    private static final String DISPLAY_CODE = "CASE WHEN t.child_kind = 'ADD_ON' THEN t.code ELSE t.code || '-1' END";

    /** Pieces a round may still deliver: what it covers less what left against it, never more than the item still needs. */
    private static final String REMAINING = """
        COALESCE((SELECT SUM(GREATEST(0, LEAST(
                    l.qty - COALESCE((SELECT SUM(dri.qty) FROM sales.delivery_record_item dri
                                        JOIN sales.delivery_record dr ON dr.delivery_id = dri.delivery_id
                                       WHERE dr.delivery_request_id = l.delivery_request_id AND dri.item_id = l.item_id), 0),
                    ti.qty - ti.qty_not_delivered - COALESCE(ti.qty_delivered, 0))))
                    FROM sales.delivery_request_line l JOIN sales.ticket_item ti ON ti.item_id = l.item_id
                   WHERE l.delivery_request_id = r.delivery_request_id), 0)""";

    /** Whether an INVOICED request r still has work to do. One rule for every screen and check. With item lines it is goods
     * left ({@link #REMAINING}). A request with no lines (imported from the tax invoice register) has no quantity to
     * count, so it is finished only when its ship status is on the delivered side of the catalog (DELIVERED or one of her own)
     * or one of its trip stops was delivered. */
    static final String WORK_LEFT = """
        (CASE WHEN EXISTS (SELECT 1 FROM sales.delivery_request_line l0 WHERE l0.delivery_request_id = r.delivery_request_id)
              THEN\s(""" + REMAINING + """
) > 0
              ELSE NOT EXISTS (SELECT 1 FROM sales.delivery_ship_status s0 WHERE s0.code = r.ship_status AND s0.grp = 'DELIVERED')
                   AND NOT EXISTS (SELECT 1 FROM sales.delivery_trip_round x0
                                    WHERE x0.delivery_request_id = r.delivery_request_id AND x0.state = 'DELIVERED') END)""";

    private static final String ITEM_COLUMNS = """
        r.delivery_request_id, r.ticket_id, r.round_no, r.status, %s AS display_code, t.customer_name,
        p.name AS project_name, NULLIF(TRIM(CONCAT_WS(' ', e.first_name_th, e.last_name_th)), '') AS owner_name,
        r.note, r.sent_at, r.forwarded_at, r.requested_date, r.customer_pickup, %s AS remaining,
        r.delivery_address, r.delivery_map_url, r.delivery_contacts::text AS delivery_contacts, r.invoice_number, r.planned_ship_date, r.ship_status, r.ship_remark,
        (CAST(:wide AS boolean) OR t.created_by = :viewer OR t.keyed_by = :viewer) AS can_open,
        (r.status = 'FORWARDED' AND EXISTS (SELECT 1 FROM sales.attachment a
                                             WHERE a.delivery_request_id = r.delivery_request_id AND a.attach_type = 'INVOICE'
                                               AND (r.forwarded_at IS NULL OR a.uploaded_at >= r.forwarded_at))) AS invoice_file_unconfirmed,
        (r.invoiced_outside AND r.warehouse_checked_at IS NULL AND r.status IN ('FORWARDED','INVOICED')) AS awaiting_check""".formatted(DISPLAY_CODE, REMAINING);

    private static final String ITEM_FROM = """
        FROM sales.delivery_request r
        JOIN sales.ticket t ON t.ticket_id = r.ticket_id
        LEFT JOIN customers.project p ON p.project_id = t.project_id
        LEFT JOIN hr.employee e ON e.employee_id = t.created_by""";

    /** The to-do rows (spec 0023): every SENT, FORWARDED and INVOICED round of a live deal that is on no open trip and, once
     * invoiced, still has goods to deliver. {@link #unplanned} and the TODO group of {@link #outbound} both read it. */
    private static final String UNPLANNED_WHERE = """
        r.status IN ('SENT','FORWARDED','INVOICED') AND t.lifecycle = 'ACTIVE'
               AND r.ship_status IS DISTINCT FROM 'CANCELLED'
               AND NOT EXISTS (SELECT 1 FROM sales.delivery_trip_round x
                                WHERE x.delivery_request_id = r.delivery_request_id AND x.state = 'PLANNED'
                                  AND r.status = 'INVOICED')
               AND (r.status <> 'INVOICED' OR
        """ + WORK_LEFT + ")";

    private static final String DELAYED = """
        EXISTS (SELECT 1 FROM sales.delivery_trip_round x
                 WHERE x.delivery_request_id = r.delivery_request_id AND x.state = 'DELAYED') AS delayed""";

    /** Every SENT, FORWARDED and INVOICED round of a live deal that is on no open trip, by requested date. */
    public List<RoundItem> unplanned(Viewer viewer) {
        return jdbc.query("SELECT " + ITEM_COLUMNS + ", " + DELAYED + """
            , CAST(NULL AS text) AS state, CAST(NULL AS text) AS other_docs
            """ + ITEM_FROM + " WHERE " + UNPLANNED_WHERE + """

             ORDER BY r.requested_date NULLS LAST, r.sent_at NULLS LAST, r.delivery_request_id
            """, viewerParams(viewer), (rs, n) -> item(rs));
    }

    /**
     * The one list behind ส่งของออก (request #141): every sent request of a live deal, in two groups that never overlap.
     * DELIVERED (ส่งสินค้าแล้ว) is a request whose status is on the delivered side (the manager's own choice, or the imported
     * ones marked ส่งมอบสินค้าเรียบร้อย), or an invoiced one with nothing left to deliver (what the manager, or sales before this
     * change, recorded), or one recorded in full before its invoice. QUEUE is every other one: waiting for its invoice, ตามรอบรถ with no trip yet, on an open trip, a pickup
     * not collected, partly delivered, delayed. {@code day} is the date column: the last delivery's Bangkok day when delivered,
     * else the planned trip's date, else the planned ship date, else the requested date. {@code q} and the day range cut both
     * groups; the counts are over that same cut, whichever view is shown.
     */
    private static final String DESK = "WITH b AS (SELECT " + ITEM_COLUMNS + ", " + DELAYED + """
        , CAST(NULL AS text) AS state, CAST(NULL AS text) AS other_docs, COALESCE(r.invoice_customer_name, t.customer_name) AS inv_cust,
               COALESCE(sc.label_th, 'ยังไม่ระบุสถานะ') AS status_label, sc.grp AS status_group,
               COALESCE(sc.grp = 'DELIVERED' OR (r.status = 'INVOICED' AND (NOT
        """ + WORK_LEFT + """
         OR (t.lifecycle <> 'ACTIVE' AND NOT EXISTS (SELECT 1 FROM sales.delivery_request_line l2 WHERE l2.delivery_request_id = r.delivery_request_id))))
               OR (r.status <> 'INVOICED' AND EXISTS (SELECT 1 FROM sales.delivery_record hr1 WHERE hr1.delivery_request_id = r.delivery_request_id)
                   AND EXISTS (SELECT 1 FROM sales.delivery_request_line l3 WHERE l3.delivery_request_id = r.delivery_request_id) AND NOT
        """ + WORK_LEFT + """
), FALSE)
               AS is_done, r.invoice_date AS inv_date, t.lifecycle,
               EXISTS (SELECT 1 FROM sales.delivery_record hr0 WHERE hr0.delivery_request_id = r.delivery_request_id) AS has_record,
               (SELECT ev.reason FROM sales.delivery_request_event ev WHERE ev.delivery_request_id = r.delivery_request_id
                   AND ev.kind = 'DOC_CORRECTION' AND r.ship_status = 'DOC_CORRECTED' ORDER BY ev.created_at DESC, ev.event_id DESC LIMIT 1) AS correction_reason,
               (SELECT q.number FROM sales.quotation q WHERE q.quotation_id = r.quotation_id) AS quotation_number
        """ + ITEM_FROM + """

          LEFT JOIN sales.delivery_ship_status sc ON sc.code = r.ship_status
         WHERE r.status IN ('SENT','FORWARDED','INVOICED') AND t.lifecycle IN ('ACTIVE','COMPLETED')),
        g AS (SELECT b.*, CASE WHEN b.ship_status = 'CANCELLED' THEN 'CANCELLED' WHEN b.is_done THEN 'DELIVERED' WHEN b.lifecycle = 'ACTIVE' THEN 'QUEUE' END AS grp,
                     lr.done_on, lr.done_by_name, pt.trip_id, pt.trip_date, pt.trip_slot, pt.trip_vehicle_type,
                     CASE WHEN lr.done_on IS NOT NULL THEN 'RECORDED'
                          WHEN NOT EXISTS (SELECT 1 FROM sales.delivery_request_line l1 WHERE l1.delivery_request_id = b.delivery_request_id)
                          THEN 'IMPORTED' ELSE 'STATUS' END AS done_source
                FROM b
                LEFT JOIN LATERAL (SELECT (dr.delivered_at AT TIME ZONE 'Asia/Bangkok')::date AS done_on,
                                          NULLIF(TRIM(CONCAT_WS(' ', de.first_name_th, de.last_name_th)), '') AS done_by_name
                                     FROM sales.delivery_record dr LEFT JOIN hr.employee de ON de.employee_id = dr.delivered_by
                                    WHERE b.is_done AND dr.delivery_request_id = b.delivery_request_id
                                    ORDER BY dr.delivered_at DESC, dr.delivery_id DESC LIMIT 1) lr ON TRUE
                LEFT JOIN LATERAL (SELECT d.delivery_trip_id AS trip_id, d.delivery_date AS trip_date, d.time_slot AS trip_slot, d.vehicle_type AS trip_vehicle_type
                                     FROM sales.delivery_trip_round x JOIN sales.delivery_trip d ON d.delivery_trip_id = x.delivery_trip_id
                                    WHERE NOT b.is_done AND x.delivery_request_id = b.delivery_request_id AND x.state = 'PLANNED' AND d.status = 'OPEN'
                                    ORDER BY d.delivery_date, d.delivery_trip_id LIMIT 1) pt ON TRUE
               WHERE b.is_done OR b.lifecycle = 'ACTIVE'),
        f AS (SELECT g.*, CASE WHEN g.grp = 'DELIVERED'
                               THEN COALESCE(g.done_on,
                                    (SELECT LEAST(MAX(d2.delivery_date), (now() AT TIME ZONE 'Asia/Bangkok')::date) FROM sales.delivery_trip_round x2 JOIN sales.delivery_trip d2 ON d2.delivery_trip_id = x2.delivery_trip_id
                                      WHERE x2.delivery_request_id = g.delivery_request_id AND x2.state = 'DELIVERED'),
                                    g.planned_ship_date, g.inv_date, g.requested_date)
                               ELSE COALESCE(g.trip_date, g.planned_ship_date, g.requested_date) END AS day_key
                FROM g
               WHERE (CAST(:ql AS text) IS NULL OR g.customer_name ILIKE :ql OR g.inv_cust ILIKE :ql OR g.invoice_number ILIKE :ql
                      OR g.display_code ILIKE :ql OR g.project_name ILIKE :ql OR g.note ILIKE :ql OR g.ship_remark ILIKE :ql)),
        h AS (SELECT * FROM f WHERE (CAST(:dFrom AS date) IS NULL OR day_key >= CAST(:dFrom AS date))
                                AND (CAST(:dTo AS date) IS NULL OR day_key <= CAST(:dTo AS date)))
        """;

    private static final java.util.Map<String, String> DESK_SORT = java.util.Map.of(
        "date", "day_key", "customer", "inv_cust", "doc", "invoice_number", "status", "status_label");

    /** A row of the desk: the round, its group, and what the screen needs to say when, by whom and how it left. */
    public record DeskRow(OutboundItem item, String buyer) {}

    /** One page of the desk. {@code group} QUEUE, DELIVERED or CANCELLED limits the rows (null = both); the sort is one of
     * date, customer, doc, status (newest or A-Z first by {@code desc}); a tie falls back to the newest request. */
    public List<DeskRow> desk(String group, String q, LocalDate dFrom, LocalDate dTo, String sort, boolean desc, int limit, int offset,
                              Viewer viewer) {
        String col = sort == null ? "day_key" : DESK_SORT.getOrDefault(sort, "day_key");
        String dir = desc ? "DESC" : "ASC";
        return jdbc.query(DESK + "SELECT * FROM h WHERE (CAST(:grp AS text) IS NULL OR grp = :grp) ORDER BY " + col + " " + dir
                + " NULLS LAST, delivery_request_id DESC LIMIT :lim OFFSET :off",
            deskParams(q, dFrom, dTo, viewer).addValue("grp", group).addValue("lim", limit).addValue("off", offset),
            (rs, n) -> new DeskRow(new OutboundItem(item(rs), rs.getString("grp"), rs.getObject("day_key", LocalDate.class),
                rs.getObject("trip_id", Long.class), rs.getObject("trip_date", LocalDate.class), rs.getString("trip_slot"),
                rs.getString("trip_vehicle_type"), rs.getString("status_group"), rs.getString("status_label"),
                "DELIVERED".equals(rs.getString("grp")) ? rs.getString("done_source") : null, rs.getString("done_by_name"),
                rs.getObject("done_on", LocalDate.class), rs.getBoolean("has_record"), rs.getString("correction_reason"),
                rs.getString("quotation_number")), rs.getString("inv_cust")));
    }

    /** Every row's id under the same cut, for the Excel export (at most {@code limit}). */
    public List<Long> deskIds(String group, String q, LocalDate dFrom, LocalDate dTo, int limit, Viewer viewer) {
        return jdbc.queryForList(DESK + "SELECT delivery_request_id FROM h WHERE (CAST(:grp AS text) IS NULL OR grp = :grp)"
                + " ORDER BY day_key DESC NULLS LAST, delivery_request_id DESC LIMIT :lim",
            deskParams(q, dFrom, dTo, viewer).addValue("grp", group).addValue("lim", limit), Long.class);
    }

    /** How many rows each group holds under the same {@code q} and days; a group with none is absent. */
    public Map<String, Integer> deskCounts(String q, LocalDate dFrom, LocalDate dTo, Viewer viewer) {
        Map<String, Integer> counts = new java.util.HashMap<>();
        jdbc.query(DESK + "SELECT grp, COUNT(*) AS n FROM h GROUP BY grp", deskParams(q, dFrom, dTo, viewer),
            rs -> { counts.put(rs.getString("grp"), rs.getInt("n")); });
        return counts;
    }

    private static MapSqlParameterSource deskParams(String q, LocalDate dFrom, LocalDate dTo, Viewer viewer) {
        String like = q == null || q.isBlank() ? null : "%" + q.trim().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%";
        return viewerParams(viewer).addValue("ql", like).addValue("dFrom", dFrom).addValue("dTo", dTo);
    }

    /** Every open trip, plus the closed (not cancelled) ones dated inside {@code from}..{@code to}. */
    public List<Trip> trips(LocalDate from, LocalDate to, Viewer viewer) {
        return jdbc.query("""
            SELECT * FROM sales.delivery_trip
             WHERE status = 'OPEN' OR (status = 'DONE' AND delivery_date BETWEEN :from AND :to)
             ORDER BY delivery_date, delivery_trip_id
            """, new MapSqlParameterSource().addValue("from", from).addValue("to", to), (rs, n) -> trip(rs, List.of()))
            .stream().map(t -> withRounds(t, viewer)).toList();
    }

    /** The trips tab (spec 0023 p6). {@code thisWeek}: every open trip and the finished ones in from..to; else only those in
     * from..to (null from: every trip, newest first). Cancelled trips never show. {@code q} matches an invoice number, a
     * customer or project name, a job code, เอกสารอื่น ๆ, or the trip's driver, vehicle type and route. At most {@code limit} trips. */
    public List<Trip> schedule(boolean thisWeek, LocalDate from, LocalDate to, String q, int limit, Viewer viewer) {
        String like = q == null || q.isBlank() ? null : "%" + q.trim().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%";
        boolean all = from == null;
        return jdbc.query("""
            SELECT * FROM sales.delivery_trip d
             WHERE d.status <> 'CANCELLED'
               AND (CAST(:all AS boolean) OR (CAST(:thisWeek AS boolean) AND d.status = 'OPEN')
                    OR d.delivery_date BETWEEN CAST(:from AS date) AND CAST(:to AS date))
               AND (CAST(:ql AS text) IS NULL OR d.driver ILIKE :ql OR d.vehicle_type ILIKE :ql OR d.route ILIKE :ql
                    OR EXISTS (SELECT 1 FROM sales.delivery_trip_round x
                                 JOIN sales.delivery_request r ON r.delivery_request_id = x.delivery_request_id
                                 JOIN sales.ticket t ON t.ticket_id = r.ticket_id
                                 LEFT JOIN customers.project p ON p.project_id = t.project_id
                                WHERE x.delivery_trip_id = d.delivery_trip_id AND x.state <> 'REMOVED'
                                  AND (r.invoice_number ILIKE :ql OR COALESCE(r.invoice_customer_name, t.customer_name) ILIKE :ql
                                       OR p.name ILIKE :ql OR t.code ILIKE :ql OR x.other_docs ILIKE :ql)))
             ORDER BY CASE WHEN CAST(:all AS boolean) THEN NULL ELSE d.delivery_date END,
                      CASE WHEN CAST(:all AS boolean) THEN d.delivery_date END DESC,
                      CASE WHEN CAST(:all AS boolean) THEN d.delivery_trip_id END DESC, d.delivery_trip_id
             LIMIT :lim
            """, new MapSqlParameterSource().addValue("all", all).addValue("thisWeek", thisWeek).addValue("from", from)
                .addValue("to", to).addValue("ql", like).addValue("lim", limit), (rs, n) -> trip(rs, List.of()))
            .stream().map(t -> withRounds(t, viewer)).toList();
    }

    /** A trip as the warehouse's own writes read it (every page opens). */
    public Optional<Trip> findTrip(long id) {
        return jdbc.query("SELECT * FROM sales.delivery_trip WHERE delivery_trip_id = :id", Map.of("id", id),
            (rs, n) -> trip(rs, List.of())).stream().findFirst().map(t -> withRounds(t, Viewer.INTERNAL));
    }

    /** Serializes every change to one trip. */
    public void lockTrip(long id) {
        jdbc.queryForList("SELECT 1 FROM sales.delivery_trip WHERE delivery_trip_id = :id FOR UPDATE", Map.of("id", id));
    }

    private Trip withRounds(Trip t, Viewer viewer) {
        List<RoundItem> items = jdbc.query("SELECT " + ITEM_COLUMNS + ", FALSE AS delayed, x.state, x.other_docs " + ITEM_FROM + """
             JOIN sales.delivery_trip_round x ON x.delivery_request_id = r.delivery_request_id
             WHERE x.delivery_trip_id = :id AND x.state <> 'REMOVED'
             ORDER BY r.delivery_request_id
            """, viewerParams(viewer).addValue("id", t.id()), (rs, n) -> item(rs));
        return new Trip(t.id(), t.deliveryDate(), t.route(), t.timeSlot(), t.vehicle(), t.note(), t.status(),
            t.vehicleType(), t.driver(), items);
    }

    /** The routes used before, newest first (one-tap chips). */
    public List<String> recentRoutes() {
        return new ArrayList<>(jdbc.queryForList(
            "SELECT route FROM sales.delivery_trip WHERE route IS NOT NULL GROUP BY route ORDER BY MAX(delivery_trip_id) DESC LIMIT 6",
            Map.of(), String.class));
    }

    public boolean isPickup(long roundId) {
        return Boolean.TRUE.equals(jdbc.queryForObject(
            "SELECT customer_pickup FROM sales.delivery_request WHERE delivery_request_id = :id", Map.of("id", roundId), Boolean.class));
    }

    /** INVOICED, on a live deal, with goods left, not a customer pickup: the only rounds a trip may take. */
    public boolean plannable(long roundId) {
        return Boolean.TRUE.equals(jdbc.queryForObject("SELECT EXISTS (SELECT 1 " + ITEM_FROM
            + " WHERE r.delivery_request_id = :id AND r.status = 'INVOICED' AND NOT r.customer_pickup AND r.ship_status IS DISTINCT FROM 'CANCELLED' AND t.lifecycle = 'ACTIVE' AND (NOT r.invoiced_outside OR r.warehouse_checked_at IS NOT NULL) AND " + WORK_LEFT
            + ")", Map.of("id", roundId), Boolean.class));
    }

    public long insertTrip(LocalDate date, String route, String slot, String vehicle, String note, String vehicleType,
                           String driver, long by) {
        return jdbc.queryForObject("""
            INSERT INTO sales.delivery_trip (delivery_date, route, time_slot, vehicle, note, vehicle_type, driver, created_by)
            VALUES (:d, :r, :s, :v, :n, :vt, :dr, :by) RETURNING delivery_trip_id
            """, params(date, route, slot, vehicle, note).addValue("vt", vehicleType).addValue("dr", driver).addValue("by", by), Long.class);
    }

    public void updateTrip(long id, LocalDate date, String route, String slot, String vehicle, String note, String vehicleType,
                           String driver) {
        jdbc.update("""
            UPDATE sales.delivery_trip SET delivery_date = :d, route = :r, time_slot = :s, vehicle = :v, note = :n,
                   vehicle_type = :vt, driver = :dr
             WHERE delivery_trip_id = :id
            """, params(date, route, slot, vehicle, note).addValue("vt", vehicleType).addValue("dr", driver).addValue("id", id));
    }

    /** The open trip a delivery-form round joins: same date, slot and vehicle type, and no other driver named on it. A trip
     * already carrying the typed driver comes before one with nobody named. */
    public Optional<Long> matchingOpenTrip(LocalDate date, String slot, String vehicleType, String driver) {
        return jdbc.queryForList("""
            SELECT delivery_trip_id FROM sales.delivery_trip
             WHERE status = 'OPEN' AND delivery_date = :d AND time_slot = :s AND vehicle_type = :vt
               AND (driver IS NULL OR CAST(:dr AS text) IS NULL OR lower(driver) = lower(CAST(:dr AS text)))
             ORDER BY CASE WHEN lower(driver) = lower(CAST(:dr AS text)) THEN 0 WHEN driver IS NULL THEN 1 ELSE 2 END, delivery_trip_id
             LIMIT 1
            """, new MapSqlParameterSource().addValue("d", date).addValue("s", slot).addValue("vt", vehicleType)
                .addValue("dr", driver), Long.class).stream().findFirst();
    }

    public void setDriver(long tripId, String driver) {
        jdbc.update("UPDATE sales.delivery_trip SET driver = :dr WHERE delivery_trip_id = :id", Map.of("id", tripId, "dr", driver));
    }

    /** The open trip the round is PLANNED on, if any. */
    public Optional<Long> openTripOf(long roundId) {
        return jdbc.queryForList("""
            SELECT x.delivery_trip_id FROM sales.delivery_trip_round x
              JOIN sales.delivery_trip d ON d.delivery_trip_id = x.delivery_trip_id
             WHERE x.delivery_request_id = :r AND x.state = 'PLANNED' AND d.status = 'OPEN'
             ORDER BY x.delivery_trip_id LIMIT 1
            """, Map.of("r", roundId), Long.class).stream().findFirst();
    }

    /** The open trips that still hold a delayed row of this round (it was put off and is being planned again). */
    public List<Long> delayedTripsOf(long roundId) {
        return jdbc.queryForList("""
            SELECT x.delivery_trip_id FROM sales.delivery_trip_round x JOIN sales.delivery_trip d ON d.delivery_trip_id = x.delivery_trip_id
             WHERE x.delivery_request_id = :r AND x.state = 'DELAYED' AND d.status = 'OPEN' ORDER BY x.delivery_trip_id
            """, Map.of("r", roundId), Long.class);
    }

    /** เอกสารอื่น ๆ the round's job carries on that trip (any row of the job), null when none. */
    public String otherDocsOf(long tripId, long roundId) {
        return jdbc.queryForList("""
            SELECT x.other_docs FROM sales.delivery_trip_round x
              JOIN sales.delivery_request r ON r.delivery_request_id = x.delivery_request_id
             WHERE x.delivery_trip_id = :t AND x.other_docs IS NOT NULL
               AND r.ticket_id = (SELECT ticket_id FROM sales.delivery_request WHERE delivery_request_id = :r)
             ORDER BY x.updated_at DESC LIMIT 1
            """, Map.of("t", tripId, "r", roundId), String.class).stream().findFirst().orElse(null);
    }

    /** Writes เอกสารอื่น ๆ on one row only when it has none (a row that moved brings its job's text along). */
    public void carryOtherDocs(long tripId, long roundId, String docs) {
        if (docs != null) {
            jdbc.update("UPDATE sales.delivery_trip_round SET other_docs = :o WHERE delivery_trip_id = :t AND delivery_request_id = :r AND other_docs IS NULL",
                Map.of("t", tripId, "r", roundId, "o", docs));
        }
    }

    /** Whether any row of the trip was delivered. */
    public boolean hasDelivered(long tripId) {
        return Boolean.TRUE.equals(jdbc.queryForObject(
            "SELECT EXISTS (SELECT 1 FROM sales.delivery_trip_round WHERE delivery_trip_id = :t AND state = 'DELIVERED')",
            Map.of("t", tripId), Boolean.class));
    }

    /** เอกสารอื่น ๆ on every row of one job on one trip; returns how many rows took it. */
    public int setOtherDocs(long tripId, long ticketId, String otherDocs) {
        return jdbc.update("""
            UPDATE sales.delivery_trip_round x SET other_docs = :o
              FROM sales.delivery_request r
             WHERE r.delivery_request_id = x.delivery_request_id AND x.delivery_trip_id = :t AND r.ticket_id = :k
               AND x.state <> 'REMOVED'
            """, new MapSqlParameterSource().addValue("t", tripId).addValue("k", ticketId).addValue("o", otherDocs));
    }

    /** One active employee a typed driver name may mean: Thai and English full and first names, nickname, and whether they are Sales Support. */
    public record DriverCandidate(long employeeId, String thaiName, String englishName, String nickname, boolean salesSupport,
                                  String thaiFirst, String englishFirst, String displayName) {}

    public List<DriverCandidate> driverCandidates() {
        return jdbc.query("""
            SELECT e.employee_id, CONCAT_WS(' ', e.first_name_th, e.last_name_th) AS th,
                   CONCAT_WS(' ', e.first_name_en, e.last_name_en) AS en, e.nickname, e.first_name_th, e.first_name_en,
                   (%s OR COALESCE(p.name_th, '') ILIKE '%%support%%') AS support
              FROM hr.employee e LEFT JOIN hr.position p ON p.position_id = e.position_id
             WHERE e.is_active
            """.formatted(th.co.glr.hr.auth.EmployeeGrants.holds("e", th.co.glr.hr.auth.Capability.MANAGE_ALL_SALES_DOCUMENTS)),
            Map.of(), (rs, n) -> new DriverCandidate(rs.getLong("employee_id"), rs.getString("th"), rs.getString("en"),
                rs.getString("nickname"), rs.getBoolean("support"), rs.getString("first_name_th"), rs.getString("first_name_en"),
                rs.getString("th")));
    }

    public void setStatus(long id, String status) {
        jdbc.update("UPDATE sales.delivery_trip SET status = :s WHERE delivery_trip_id = :id", Map.of("id", id, "s", status));
    }

    /** Adds the round to the trip, or puts a delayed/removed row of the same trip back. */
    public void plan(long tripId, long roundId) {
        jdbc.update("""
            INSERT INTO sales.delivery_trip_round (delivery_trip_id, delivery_request_id) VALUES (:t, :r)
            ON CONFLICT (delivery_trip_id, delivery_request_id) DO UPDATE SET state = 'PLANNED', updated_at = clock_timestamp()
            """, Map.of("t", tripId, "r", roundId));
    }

    public void setState(long tripId, long roundId, String state) {
        jdbc.update("""
            UPDATE sales.delivery_trip_round SET state = :s, updated_at = clock_timestamp()
             WHERE delivery_trip_id = :t AND delivery_request_id = :r
            """, Map.of("t", tripId, "r", roundId, "s", state));
    }

    public boolean plannedElsewhere(long tripId, long roundId) {
        return Boolean.TRUE.equals(jdbc.queryForObject("""
            SELECT EXISTS (SELECT 1 FROM sales.delivery_trip_round
                            WHERE delivery_request_id = :r AND state = 'PLANNED' AND delivery_trip_id <> :t)
            """, Map.of("t", tripId, "r", roundId), Boolean.class));
    }

    public Recipients recipients(long roundId) {
        return jdbc.queryForObject("SELECT t.created_by, t.keyed_by, r.requested_by, " + DISPLAY_CODE
            + " AS display_code, t.customer_name " + ITEM_FROM + " WHERE r.delivery_request_id = :id",
            Map.of("id", roundId), (rs, n) -> new Recipients(rs.getObject("created_by", Long.class),
                rs.getObject("keyed_by", Long.class), rs.getObject("requested_by", Long.class),
                rs.getString("display_code") + " คำขอส่งของ ครั้งที่ " + roundNo(roundId), rs.getString("customer_name")));
    }

    public long ticketIdOf(long roundId) {
        return jdbc.queryForObject("SELECT ticket_id FROM sales.delivery_request WHERE delivery_request_id = :id",
            Map.of("id", roundId), Long.class);
    }

    private int roundNo(long roundId) {
        return jdbc.queryForObject("SELECT round_no FROM sales.delivery_request WHERE delivery_request_id = :id",
            Map.of("id", roundId), Integer.class);
    }

    private static MapSqlParameterSource params(LocalDate date, String route, String slot, String vehicle, String note) {
        return new MapSqlParameterSource().addValue("d", date).addValue("r", route).addValue("s", slot)
            .addValue("v", vehicle).addValue("n", note);
    }

    private static Trip trip(ResultSet rs, List<RoundItem> items) throws SQLException {
        return new Trip(rs.getLong("delivery_trip_id"), rs.getObject("delivery_date", LocalDate.class), rs.getString("route"),
            rs.getString("time_slot"), rs.getString("vehicle"), rs.getString("note"), rs.getString("status"),
            rs.getString("vehicle_type"), rs.getString("driver"), items);
    }

    private static RoundItem item(ResultSet rs) throws SQLException {
        BigDecimal remaining = rs.getBigDecimal("remaining");
        return new RoundItem(rs.getLong("delivery_request_id"), rs.getLong("ticket_id"), rs.getInt("round_no"),
            rs.getString("status"), rs.getString("display_code"), rs.getString("customer_name"), rs.getString("project_name"),
            rs.getString("owner_name"), rs.getString("note"), instant(rs.getTimestamp("sent_at")),
            instant(rs.getTimestamp("forwarded_at")), remaining, rs.getBoolean("delayed"), rs.getString("state"),
            rs.getObject("requested_date", LocalDate.class), rs.getBoolean("customer_pickup"), null, rs.getString("delivery_address"), rs.getString("delivery_map_url"),
            th.co.glr.hr.deliveryrequest.DeliveryContactsJson.read(rs.getString("delivery_contacts")), rs.getString("invoice_number"),
            rs.getObject("planned_ship_date", LocalDate.class), rs.getString("ship_status"), rs.getString("ship_remark"), rs.getString("other_docs"), rs.getBoolean("can_open"),
            rs.getBoolean("invoice_file_unconfirmed"), rs.getBoolean("awaiting_check"));
    }

    private static Instant instant(Timestamp ts) {
        return ts == null ? null : ts.toInstant();
    }
}
