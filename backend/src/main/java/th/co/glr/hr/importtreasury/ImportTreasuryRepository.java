package th.co.glr.hr.importtreasury;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.support.GeneratedKeyHolder;
import org.springframework.stereotype.Repository;
import th.co.glr.hr.importtreasury.ImportTreasuryDtos.FactoryFileDto;
import th.co.glr.hr.importtreasury.ImportTreasuryDtos.FxFailure;
import th.co.glr.hr.importtreasury.ImportTreasuryDtos.FxRateDto;
import th.co.glr.hr.importtreasury.ImportTreasuryDtos.FileLocation;
import th.co.glr.hr.importtreasury.ImportTreasuryDtos.SupplierInvoiceDto;

@Repository
public class ImportTreasuryRepository {
    private static final String FILE_SELECT = """
        SELECT ff.factory_file_id, ff.factory_id, ff.kind, a.file_name, a.mime_type, a.file_size, ff.note, ff.valid_from,
               ff.uploaded_by, NULLIF(TRIM(CONCAT_WS(' ', e.first_name_th, e.last_name_th)), '') AS uploaded_by_name,
               ff.uploaded_at
          FROM sales.factory_file ff
          JOIN hr.file_attachment a ON a.attachment_id = ff.attachment_id
          LEFT JOIN hr.employee e ON e.employee_id = ff.uploaded_by
         WHERE ff.removed_at IS NULL
        """;

    private final NamedParameterJdbcTemplate jdbc;

    public ImportTreasuryRepository(NamedParameterJdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public record FactoryRow(long id, String name, String country, Integer creditDays) {
    }

    public List<FactoryRow> factories() {
        return jdbc.query("SELECT factory_id, name, country, credit_days FROM price_catalog.factories ORDER BY name",
            (rs, i) -> new FactoryRow(rs.getLong(1), rs.getString(2), rs.getString(3), (Integer) rs.getObject(4)));
    }

    public Optional<FactoryRow> factory(long id) {
        return jdbc.query("SELECT factory_id, name, country, credit_days FROM price_catalog.factories WHERE factory_id = :id",
            Map.of("id", id), (rs, i) -> new FactoryRow(rs.getLong(1), rs.getString(2), rs.getString(3), (Integer) rs.getObject(4)))
            .stream().findFirst();
    }

    public void setCreditDays(long factoryId, Integer creditDays) {
        jdbc.update("UPDATE price_catalog.factories SET credit_days = :d WHERE factory_id = :id",
            new MapSqlParameterSource().addValue("d", creditDays).addValue("id", factoryId));
    }

    public boolean factoryExists(long id) {
        return Boolean.TRUE.equals(jdbc.queryForObject(
            "SELECT EXISTS (SELECT 1 FROM price_catalog.factories WHERE factory_id = :id)", Map.of("id", id), Boolean.class));
    }

    /** The newest live file of each factory and kind. */
    public List<FactoryFileDto> newestFiles() {
        return jdbc.query(FILE_SELECT.replace("SELECT ff.", "SELECT DISTINCT ON (ff.factory_id, ff.kind) ff.")
            + " ORDER BY ff.factory_id, ff.kind, ff.uploaded_at DESC, ff.factory_file_id DESC", (rs, i) -> map(rs));
    }

    public List<FactoryFileDto> filesOf(long factoryId) {
        return jdbc.query(FILE_SELECT + " AND ff.factory_id = :f ORDER BY ff.uploaded_at DESC, ff.factory_file_id DESC",
            Map.of("f", factoryId), (rs, i) -> map(rs));
    }

    public Optional<FactoryFileDto> file(long fileId) {
        return jdbc.query(FILE_SELECT + " AND ff.factory_file_id = :id", Map.of("id", fileId), (rs, i) -> map(rs))
            .stream().findFirst();
    }

    public Optional<FileLocation> location(long fileId) {
        return jdbc.query("""
            SELECT a.file_name, a.mime_type, a.attachment_id FROM sales.factory_file ff
              JOIN hr.file_attachment a ON a.attachment_id = ff.attachment_id
             WHERE ff.factory_file_id = :id AND ff.removed_at IS NULL
            """, Map.of("id", fileId),
            (rs, i) -> new FileLocation(rs.getString(1), rs.getString(2), rs.getLong(3))).stream().findFirst();
    }

    public long insertAttachment(String domain, long ownerId, String fileName, String storageKey, String mime, long size, long by) {
        GeneratedKeyHolder key = new GeneratedKeyHolder();
        jdbc.update("""
            INSERT INTO hr.file_attachment (domain, owner_id, file_name, file_path, mime_type, file_size, uploaded_by)
            VALUES (:d, :f, :n, :p, :m, :s, :u)
            """, new MapSqlParameterSource().addValue("d", domain).addValue("f", ownerId).addValue("n", fileName).addValue("p", storageKey)
                .addValue("m", mime).addValue("s", size).addValue("u", by), key, new String[]{"attachment_id"});
        return key.getKey().longValue();
    }

    public long insertFile(long factoryId, String kind, long attachmentId, String note, LocalDate validFrom, long by) {
        GeneratedKeyHolder key = new GeneratedKeyHolder();
        jdbc.update("""
            INSERT INTO sales.factory_file (factory_id, kind, attachment_id, note, valid_from, uploaded_by)
            VALUES (:f, :k, :a, :n, :v, :u)
            """, new MapSqlParameterSource().addValue("f", factoryId).addValue("k", kind).addValue("a", attachmentId)
                .addValue("n", note).addValue("v", validFrom).addValue("u", by), key, new String[]{"factory_file_id"});
        return key.getKey().longValue();
    }

    public int remove(long fileId, long by) {
        return jdbc.update("""
            UPDATE sales.factory_file SET removed_by = :u, removed_at = now()
             WHERE factory_file_id = :id AND removed_at IS NULL
            """, Map.of("u", by, "id", fileId));
    }

    private static FactoryFileDto map(java.sql.ResultSet rs) throws java.sql.SQLException {
        long size = rs.getLong("file_size");
        Long fileSize = rs.wasNull() ? null : size;
        java.sql.Date valid = rs.getDate("valid_from");
        return new FactoryFileDto(rs.getLong("factory_file_id"), rs.getLong("factory_id"), rs.getString("kind"),
            rs.getString("file_name"), rs.getString("mime_type"), fileSize, rs.getString("note"),
            valid == null ? null : valid.toLocalDate(), rs.getLong("uploaded_by"), rs.getString("uploaded_by_name"),
            rs.getTimestamp("uploaded_at").toInstant());
    }

    private static final String EMP_NAME = "NULLIF(TRIM(CONCAT_WS(' ', %s.first_name_th, %s.last_name_th)), '')";
    private static final String INVOICE_SELECT = """
        SELECT i.supplier_invoice_id, i.factory_id, f.name AS factory_name, i.invoice_no, i.invoice_date, i.amount,
               i.currency, i.credit_days, i.due_date, (i.due_date - :today) AS days_to_due, i.shipment_round_id,
               CASE WHEN sr.shipment_round_id IS NULL THEN NULL
                    ELSE COALESCE(NULLIF(TRIM(sr.label), ''), 'รอบ #' || sr.shipment_round_id) END AS round_label,
               i.attachment_id, a.file_name, i.note, i.paid_on, %s AS paid_by_name, i.paid_marked_at, i.cancelled_at,
               %s AS cancelled_by_name, i.cancel_reason, %s AS created_by_name, i.created_at
          FROM sales.supplier_invoice i
          JOIN price_catalog.factories f ON f.factory_id = i.factory_id
          LEFT JOIN sales.shipment_round sr ON sr.shipment_round_id = i.shipment_round_id
          LEFT JOIN hr.file_attachment a ON a.attachment_id = i.attachment_id
          LEFT JOIN hr.employee pe ON pe.employee_id = i.paid_by
          LEFT JOIN hr.employee ce ON ce.employee_id = i.cancelled_by
          LEFT JOIN hr.employee cr ON cr.employee_id = i.created_by
        """.formatted(EMP_NAME.formatted("pe", "pe"), EMP_NAME.formatted("ce", "ce"), EMP_NAME.formatted("cr", "cr"));

    public List<SupplierInvoiceDto> invoices(String status, Long factoryId, LocalDate today) {
        String where = switch (status) {
            case "PAID" -> " WHERE i.paid_on IS NOT NULL AND i.cancelled_at IS NULL";
            case "ALL" -> " WHERE TRUE";
            default -> " WHERE i.paid_on IS NULL AND i.cancelled_at IS NULL";
        };
        String order = switch (status) {
            case "PAID" -> " ORDER BY i.paid_on DESC, i.paid_marked_at DESC, i.supplier_invoice_id DESC";
            case "ALL" -> " ORDER BY i.due_date DESC, i.supplier_invoice_id DESC";
            default -> " ORDER BY i.due_date, i.supplier_invoice_id";
        };
        MapSqlParameterSource p = new MapSqlParameterSource().addValue("today", today);
        if (factoryId != null) {
            where += " AND i.factory_id = :f";
            p.addValue("f", factoryId);
        }
        return jdbc.query(INVOICE_SELECT + where + order, p, (rs, i) -> mapInvoice(rs));
    }

    public Optional<SupplierInvoiceDto> invoice(long id, LocalDate today) {
        return jdbc.query(INVOICE_SELECT + " WHERE i.supplier_invoice_id = :id", Map.of("id", id, "today", today),
            (rs, i) -> mapInvoice(rs)).stream().findFirst();
    }

    /** Locks the row so two people cannot pay or cancel it at once. */
    public boolean lockInvoice(long id) {
        return !jdbc.queryForList("SELECT 1 FROM sales.supplier_invoice WHERE supplier_invoice_id = :id FOR UPDATE",
            Map.of("id", id), Integer.class).isEmpty();
    }

    public record InvoiceFields(long factoryId, String invoiceNo, LocalDate invoiceDate, BigDecimal amount, String currency,
                                Integer creditDays, LocalDate dueDate, Long shipmentRoundId, String note) {
    }

    public boolean roundExists(long id) {
        return Boolean.TRUE.equals(jdbc.queryForObject(
            "SELECT EXISTS (SELECT 1 FROM sales.shipment_round WHERE shipment_round_id = :id)", Map.of("id", id), Boolean.class));
    }

    public boolean invoiceNoTaken(long factoryId, String invoiceNo, Long exceptId) {
        return Boolean.TRUE.equals(jdbc.queryForObject("""
            SELECT EXISTS (SELECT 1 FROM sales.supplier_invoice WHERE factory_id = :f AND lower(invoice_no) = lower(:n)
                              AND cancelled_at IS NULL AND supplier_invoice_id <> :x)
            """, new MapSqlParameterSource().addValue("f", factoryId).addValue("n", invoiceNo)
                .addValue("x", exceptId == null ? -1L : exceptId), Boolean.class));
    }

    private static MapSqlParameterSource fields(InvoiceFields v, long by) {
        return new MapSqlParameterSource().addValue("f", v.factoryId()).addValue("no", v.invoiceNo())
            .addValue("d", v.invoiceDate()).addValue("a", v.amount()).addValue("c", v.currency())
            .addValue("cd", v.creditDays()).addValue("due", v.dueDate()).addValue("r", v.shipmentRoundId())
            .addValue("n", v.note()).addValue("u", by);
    }

    public long insertInvoice(InvoiceFields v, Long attachmentId, long by) {
        GeneratedKeyHolder key = new GeneratedKeyHolder();
        jdbc.update("""
            INSERT INTO sales.supplier_invoice (factory_id, invoice_no, invoice_date, amount, currency, credit_days, due_date,
                   shipment_round_id, attachment_id, note, created_by, updated_by)
            VALUES (:f, :no, :d, :a, :c, :cd, :due, :r, :att, :n, :u, :u)
            """, fields(v, by).addValue("att", attachmentId), key, new String[]{"supplier_invoice_id"});
        return key.getKey().longValue();
    }

    public void updateInvoice(long id, InvoiceFields v, long by) {
        jdbc.update("""
            UPDATE sales.supplier_invoice SET factory_id = :f, invoice_no = :no, invoice_date = :d, amount = :a,
                   currency = :c, credit_days = :cd, due_date = :due, shipment_round_id = :r, note = :n,
                   updated_by = :u, updated_at = now()
             WHERE supplier_invoice_id = :id
            """, fields(v, by).addValue("id", id));
    }

    public void markPaid(long id, LocalDate paidOn, long by) {
        jdbc.update("""
            UPDATE sales.supplier_invoice SET paid_on = :p, paid_by = :u, paid_marked_at = now(), updated_by = :u, updated_at = now()
             WHERE supplier_invoice_id = :id
            """, Map.of("p", paidOn, "u", by, "id", id));
    }

    public void undoPaid(long id, long by) {
        jdbc.update("""
            UPDATE sales.supplier_invoice SET paid_on = NULL, paid_by = NULL, paid_marked_at = NULL, updated_by = :u, updated_at = now()
             WHERE supplier_invoice_id = :id
            """, Map.of("u", by, "id", id));
    }

    public void cancel(long id, String reason, long by) {
        jdbc.update("""
            UPDATE sales.supplier_invoice SET cancelled_at = now(), cancelled_by = :u, cancel_reason = :r, updated_by = :u, updated_at = now()
             WHERE supplier_invoice_id = :id
            """, Map.of("r", reason, "u", by, "id", id));
    }

    public Optional<FileLocation> invoiceFile(long id) {
        return jdbc.query("""
            SELECT a.file_name, a.mime_type, a.attachment_id FROM sales.supplier_invoice i
              JOIN hr.file_attachment a ON a.attachment_id = i.attachment_id
             WHERE i.supplier_invoice_id = :id
            """, Map.of("id", id), (rs, i) -> new FileLocation(rs.getString(1), rs.getString(2), rs.getLong(3)))
            .stream().findFirst();
    }

    public record DueTotal(String currency, int count, int overdue, LocalDate nextDue, BigDecimal amount) {
    }

    /** Unpaid, not cancelled invoices due on or before {@code until}, one row per currency. */
    public List<DueTotal> dueTotals(LocalDate today, LocalDate until) {
        return jdbc.query("""
            SELECT currency, COUNT(*) AS n, COUNT(*) FILTER (WHERE due_date < :today) AS late, MIN(due_date) AS next_due,
                   SUM(amount) AS total
              FROM sales.supplier_invoice
             WHERE paid_on IS NULL AND cancelled_at IS NULL AND due_date <= :until
             GROUP BY currency ORDER BY currency
            """, Map.of("today", today, "until", until), (rs, i) -> new DueTotal(rs.getString("currency").trim(),
            rs.getInt("n"), rs.getInt("late"), rs.getObject("next_due", LocalDate.class), rs.getBigDecimal("total")));
    }

    public record DueInvoice(long id, String factoryName, String invoiceNo, BigDecimal amount, String currency, LocalDate dueDate) {
    }

    /** Active import team: the same division rule the role notices use (NotificationRepository, role import). */
    public List<Long> importEmployeeIds() {
        return jdbc.queryForList("""
            SELECT e.employee_id FROM hr.employee e JOIN hr.division d ON d.division_id = e.division_id
             WHERE d.source_code ILIKE 'PCIM%' AND e.is_active = TRUE ORDER BY e.employee_id
            """, Map.of(), Long.class);
    }

    public List<DueInvoice> invoicesDueBetween(LocalDate from, LocalDate to) {
        return jdbc.query("""
            SELECT i.supplier_invoice_id, f.name, i.invoice_no, i.amount, i.currency, i.due_date
              FROM sales.supplier_invoice i JOIN price_catalog.factories f ON f.factory_id = i.factory_id
             WHERE i.paid_on IS NULL AND i.cancelled_at IS NULL AND i.due_date BETWEEN :from AND :to ORDER BY i.supplier_invoice_id
            """, Map.of("from", from, "to", to), (rs, i) -> new DueInvoice(rs.getLong(1), rs.getString(2), rs.getString(3),
            rs.getBigDecimal(4), rs.getString(5).trim(), rs.getObject(6, LocalDate.class)));
    }

    /** True when this call claimed the (kind, key, due date): the reminder goes out once for it. */
    public boolean claimReminder(String kind, String key, LocalDate dueDate) {
        return jdbc.update("""
            INSERT INTO sales.treasury_reminder_sent (item_kind, item_key, due_date) VALUES (:k, :key, :d)
            ON CONFLICT DO NOTHING
            """, Map.of("k", kind, "key", key, "d", dueDate)) == 1;
    }

    // ---- Slice T5: bank rates (spec 0016, AC-18 to AC-20) ----

    private static final String FX_SELECT = """
        SELECT r.bank, r.currency, r.rate_date, r.buying_tt, r.selling_tt, r.source, r.read_at, p.selling_tt AS previous_selling
          FROM sales.bank_fx_rate r
          LEFT JOIN LATERAL (SELECT x.selling_tt FROM sales.bank_fx_rate x
                              WHERE x.bank = r.bank AND x.currency = r.currency AND x.rate_date < r.rate_date
                              ORDER BY x.rate_date DESC LIMIT 1) p ON TRUE
        """;

    private static FxRateDto mapFx(java.sql.ResultSet rs, int i) throws java.sql.SQLException {
        BigDecimal selling = rs.getBigDecimal("selling_tt");
        BigDecimal previous = rs.getBigDecimal("previous_selling");
        return new FxRateDto(rs.getString("bank"), rs.getString("currency"), rs.getObject("rate_date", LocalDate.class),
            rs.getBigDecimal("buying_tt"), selling, rs.getString("source"), rs.getTimestamp("read_at").toInstant(),
            previous, previous == null ? null : selling.subtract(previous));
    }

    /** The newest stored rate of each bank and currency on or before the day (weekends and holidays keep the last one). */
    public List<FxRateDto> fxLatestUpTo(LocalDate day) {
        return jdbc.query(FX_SELECT + " WHERE r.rate_date = (SELECT max(x.rate_date) FROM sales.bank_fx_rate x"
            + " WHERE x.bank = r.bank AND x.currency = r.currency AND x.rate_date <= :d) ORDER BY r.bank, r.currency",
            Map.of("d", day), ImportTreasuryRepository::mapFx);
    }

    public Optional<FxRateDto> fx(String bank, String currency, LocalDate day) {
        return jdbc.query(FX_SELECT + " WHERE r.bank = :b AND r.currency = :c AND r.rate_date = :d",
            Map.of("b", bank, "c", currency, "d", day), ImportTreasuryRepository::mapFx).stream().findFirst();
    }

    /** The newest stored rate of this bank and currency between the two days (the band reference). */
    public Optional<FxRateDto> lastFxUpTo(String bank, String currency, LocalDate from, LocalDate day) {
        return jdbc.query(FX_SELECT + " WHERE r.bank = :b AND r.currency = :c AND r.rate_date BETWEEN :f AND :d ORDER BY r.rate_date DESC LIMIT 1",
            Map.of("b", bank, "c", currency, "f", from, "d", day), ImportTreasuryRepository::mapFx).stream().findFirst();
    }

    public record FxPointRow(String bank, String currency, LocalDate date, BigDecimal sellingTt) {
    }

    public List<FxPointRow> fxSeries(LocalDate from) {
        return jdbc.query("SELECT bank, currency, rate_date, selling_tt FROM sales.bank_fx_rate WHERE rate_date >= :f ORDER BY rate_date",
            Map.of("f", from), (rs, i) -> new FxPointRow(rs.getString(1), rs.getString(2), rs.getObject(3, LocalDate.class), rs.getBigDecimal(4)));
    }

    /** A web read replaces an earlier web read of the day, never a typed row. */
    public void upsertWebFx(String bank, String currency, LocalDate day, BigDecimal buying, BigDecimal selling, Instant readAt) {
        jdbc.update("""
            INSERT INTO sales.bank_fx_rate (bank, currency, rate_date, buying_tt, selling_tt, source, read_at)
            VALUES (:b, :c, :d, :buy, :sell, 'WEB', :at)
            ON CONFLICT (bank, currency, rate_date) DO UPDATE
               SET buying_tt = EXCLUDED.buying_tt, selling_tt = EXCLUDED.selling_tt, read_at = EXCLUDED.read_at
             WHERE sales.bank_fx_rate.source = 'WEB'
            """, new MapSqlParameterSource().addValue("b", bank).addValue("c", currency).addValue("d", day)
            .addValue("buy", buying).addValue("sell", selling).addValue("at", java.sql.Timestamp.from(readAt)));
    }

    public void upsertTypedFx(String bank, String currency, LocalDate day, BigDecimal buying, BigDecimal selling, Instant at, long actorId) {
        jdbc.update("""
            INSERT INTO sales.bank_fx_rate (bank, currency, rate_date, buying_tt, selling_tt, source, read_at, typed_by)
            VALUES (:b, :c, :d, :buy, :sell, 'TYPED', :at, :who)
            ON CONFLICT (bank, currency, rate_date) DO UPDATE
               SET buying_tt = EXCLUDED.buying_tt, selling_tt = EXCLUDED.selling_tt, source = 'TYPED',
                   read_at = EXCLUDED.read_at, typed_by = EXCLUDED.typed_by
            """, new MapSqlParameterSource().addValue("b", bank).addValue("c", currency).addValue("d", day)
            .addValue("buy", buying).addValue("sell", selling).addValue("at", java.sql.Timestamp.from(at)).addValue("who", actorId));
    }

    public void logFxRead(String bank, Instant at, boolean ok, String error) {
        jdbc.update("INSERT INTO sales.bank_fx_read_log (bank, tried_at, ok, error) VALUES (:b, :at, :ok, :e)",
            new MapSqlParameterSource().addValue("b", bank).addValue("at", java.sql.Timestamp.from(at)).addValue("ok", ok).addValue("e", error));
    }

    public void purgeFxLog(Instant before) {
        jdbc.update("DELETE FROM sales.bank_fx_read_log WHERE tried_at < :t", Map.of("t", java.sql.Timestamp.from(before)));
    }

    /** Per bank, the newest log entry when it is a failure. */
    public Map<String, FxFailure> lastFxFailures() {
        Map<String, FxFailure> out = new LinkedHashMap<>();
        jdbc.query("SELECT DISTINCT ON (bank) bank, tried_at, ok, error FROM sales.bank_fx_read_log ORDER BY bank, tried_at DESC, bank_fx_read_log_id DESC",
            rs -> {
                if (!rs.getBoolean("ok")) {
                    out.put(rs.getString("bank"), new FxFailure(rs.getTimestamp("tried_at").toInstant(), rs.getString("error")));
                }
            });
        return out;
    }

    private static SupplierInvoiceDto mapInvoice(java.sql.ResultSet rs) throws java.sql.SQLException {
        java.sql.Date paid = rs.getDate("paid_on");
        java.sql.Timestamp paidAt = rs.getTimestamp("paid_marked_at");
        java.sql.Timestamp cancelledAt = rs.getTimestamp("cancelled_at");
        String status = cancelledAt != null ? "CANCELLED" : paid != null ? "PAID" : "OPEN";
        long round = rs.getLong("shipment_round_id");
        Long roundId = rs.wasNull() ? null : round;
        return new SupplierInvoiceDto(rs.getLong("supplier_invoice_id"), rs.getLong("factory_id"), rs.getString("factory_name"),
            rs.getString("invoice_no"), rs.getObject("invoice_date", LocalDate.class), rs.getBigDecimal("amount"),
            rs.getString("currency").trim(), (Integer) rs.getObject("credit_days"), rs.getObject("due_date", LocalDate.class),
            rs.getInt("days_to_due"), roundId, rs.getString("round_label"), rs.getObject("attachment_id") != null,
            rs.getString("file_name"), rs.getString("note"), status, paid == null ? null : paid.toLocalDate(),
            rs.getString("paid_by_name"), paidAt == null ? null : paidAt.toInstant(),
            cancelledAt == null ? null : cancelledAt.toInstant(), rs.getString("cancelled_by_name"),
            rs.getString("cancel_reason"), rs.getString("created_by_name"), rs.getTimestamp("created_at").toInstant());
    }
}
