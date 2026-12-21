package th.co.glr.hr.deposit;

import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import th.co.glr.hr.auth.EmployeeAuthRepository;
import th.co.glr.hr.auth.UserPrincipal;
import th.co.glr.hr.common.ApiException;
import th.co.glr.hr.ticket.PaymentReceiptDto;
import th.co.glr.hr.ticket.TicketEventKind;
import th.co.glr.hr.ticket.TicketRepository;

/**
 * S9 of spec 0015: the Express AI number on an issued deposit notice or remaining invoice, and the "ทำใน Express แล้ว"
 * tick on a received payment. Who may act: the {@code account} role, or a sales-role holder of
 * MANAGE_ALL_SALES_DOCUMENTS (that is how Sales Support is modelled). Not the CEO: money actions are account only.
 */
@Service
public class NoticeAiService {
    private static final String DEPOSIT = "DEPOSIT";
    private static final String REMAINING = "REMAINING";

    /** One Other-job hit: a different deal whose notice or invoice carries the same AI number. */
    public record OtherJob(long ticketId, String displayCode) {}

    public record AiResult<T>(T doc, List<OtherJob> otherJobs) {}

    private final NamedParameterJdbcTemplate jdbc;
    private final EmployeeAuthRepository employeeAuth;
    private final TicketRepository tickets;
    private final DepositNoticeRepository deposits;
    private final RemainingInvoiceRepository invoices;

    public NoticeAiService(NamedParameterJdbcTemplate jdbc, EmployeeAuthRepository employeeAuth, TicketRepository tickets,
                           DepositNoticeRepository deposits, RemainingInvoiceRepository invoices) {
        this.jdbc = jdbc;
        this.employeeAuth = employeeAuth;
        this.tickets = tickets;
        this.deposits = deposits;
        this.invoices = invoices;
    }

    @Transactional
    public AiResult<DepositNoticeDto> setDepositAi(long id, NoticeAiRequest req, UserPrincipal actor) {
        long ticketId = saveAi(DEPOSIT, "sales.deposit_notice", "deposit_notice_id", id, req, actor);
        DepositNoticeDto doc = deposits.findById(id).orElseThrow();
        return new AiResult<>(doc, otherJobs(doc.aiNumber(), ticketId));
    }

    @Transactional
    public AiResult<RemainingInvoiceDocumentDto> setRemainingAi(long id, NoticeAiRequest req, UserPrincipal actor) {
        long ticketId = saveAi(REMAINING, "sales.remaining_invoice", "id", id, req, actor);
        RemainingInvoiceDocumentDto doc = invoices.findById(id).orElseThrow();
        return new AiResult<>(doc, otherJobs(doc.aiNumber(), ticketId));
    }

    /** The one gate for all four endpoints. */
    private void requireActor(UserPrincipal actor) {
        // no account-scope or lifecycle check: the spec says "always editable", also on a closed deal
        if (!"account".equals(actor.role()) && !employeeAuth.canManageAllSalesDocuments(actor)) {
            throw new ApiException(HttpStatus.FORBIDDEN, "ไม่มีสิทธิ์เข้าถึงรายการนี้");
        }
    }

    // table / idCol are fixed literals from the two callers above, never user input
    private long saveAi(String kind, String table, String idCol, long id, NoticeAiRequest req, UserPrincipal actor) {
        requireActor(actor);
        var row = jdbc.query("SELECT ticket_id, status FROM " + table + " WHERE " + idCol + " = :id FOR UPDATE",
            Map.of("id", id), (rs, n) -> Map.entry(rs.getLong("ticket_id"), rs.getString("status"))).stream().findFirst()
            .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "ไม่พบเอกสารนี้"));
        long ticketId = row.getKey();
        if (!"ISSUED".equals(row.getValue())) {
            throw new ApiException(HttpStatus.CONFLICT, "ใส่เลข AI ได้เฉพาะเอกสารที่ออกเลขแล้ว");
        }
        String number = req == null || req.aiNumber() == null ? "" : req.aiNumber().trim();
        if (number.length() > 60) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "เลข AI ยาวเกิน 60 ตัวอักษร");
        }
        java.time.LocalDate date = null;
        Long attachmentId = null;
        if (!number.isEmpty()) {
            date = req.aiDate();
            if (date == null) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "ระบุวันที่ของเลข AI");
            }
            attachmentId = req.attachmentId();
            if (attachmentId != null && !Boolean.TRUE.equals(jdbc.queryForObject(
                "SELECT EXISTS (SELECT 1 FROM sales.attachment WHERE attachment_id = :a AND ticket_id = :t)",
                Map.of("a", attachmentId, "t", ticketId), Boolean.class))) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "ไม่พบไฟล์แนบนี้ในงานเดียวกัน");
            }
        }
        MapSqlParameterSource p = new MapSqlParameterSource().addValue("id", id)
            .addValue("n", number.isEmpty() ? null : number).addValue("d", date).addValue("a", attachmentId);
        jdbc.update("UPDATE " + table + " SET ai_number = :n, ai_date = :d, ai_attachment_id = :a WHERE " + idCol + " = :id", p);
        jdbc.update("""
            INSERT INTO sales.notice_ai_event (notice_kind, notice_id, ai_number, ai_date, ai_attachment_id, actor_id, actor_name)
            VALUES (:k, :id, :n, :d, :a, :actor, :name)
            """, p.addValue("k", kind).addValue("actor", actor.id()).addValue("name", actor.name()));
        return ticketId;
    }

    /** Other deals whose live notice or invoice carries this AI number. Not unique on purpose; the screen only warns. */
    private List<OtherJob> otherJobs(String aiNumber, long ticketId) {
        if (aiNumber == null) {
            return List.of();
        }
        return jdbc.query("""
            SELECT DISTINCT t.ticket_id, t.code FROM sales.ticket t
             WHERE t.ticket_id <> :t AND (
                   EXISTS (SELECT 1 FROM sales.deposit_notice d WHERE d.ticket_id = t.ticket_id AND d.ai_number = :n AND d.status = 'ISSUED')
                OR EXISTS (SELECT 1 FROM sales.remaining_invoice r WHERE r.ticket_id = t.ticket_id AND r.ai_number = :n AND r.status = 'ISSUED'))
             ORDER BY t.ticket_id
            """, Map.of("t", ticketId, "n", aiNumber), (rs, i) -> new OtherJob(rs.getLong(1), rs.getString(2)));
    }

    /** Tick (or untick) a received payment as done in Express. A repeat tick keeps the first one. */
    @Transactional
    public PaymentReceiptDto setExpressDone(long receiptId, boolean done, UserPrincipal actor) {
        requireActor(actor);
        Long ticketId = jdbc.query("SELECT ticket_id FROM sales.payment_receipt WHERE receipt_id = :r FOR UPDATE",
            Map.of("r", receiptId), (rs, n) -> rs.getLong(1)).stream().findFirst()
            .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "ไม่พบรายการรับเงินนี้"));
        int rows = done
            ? jdbc.update("UPDATE sales.payment_receipt SET express_done_at = now(), express_done_by = :u WHERE receipt_id = :r AND express_done_at IS NULL",
                Map.of("u", actor.id(), "r", receiptId))
            : jdbc.update("UPDATE sales.payment_receipt SET express_done_at = NULL, express_done_by = NULL WHERE receipt_id = :r AND express_done_at IS NOT NULL",
                Map.of("r", receiptId));
        if (rows > 0) {
            tickets.addEvent(ticketId, actor.id(), actor.name(), TicketEventKind.EDITED, null, null,
                (done ? "ติ๊ก ทำใน Express แล้ว" : "ยกเลิกการติ๊ก ทำใน Express") + " รายการรับเงิน #" + receiptId);
        }
        return tickets.findReceiptsByTicket(ticketId).stream().filter(r -> r.receiptId() == receiptId).findFirst().orElseThrow();
    }
}
