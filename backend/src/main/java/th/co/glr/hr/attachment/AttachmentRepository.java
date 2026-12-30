package th.co.glr.hr.attachment;

import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.springframework.dao.EmptyResultDataAccessException;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.support.GeneratedKeyHolder;
import org.springframework.stereotype.Repository;

@Repository
public class AttachmentRepository {
    private final NamedParameterJdbcTemplate jdbc;

    public AttachmentRepository(NamedParameterJdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /** THE round-file predicate: linked to a round, or (once the undo of an order confirmation removed the round and kept
     * the file as a deal file) still marked with the side that uploaded it, which only round files ever have. */
    private static final String ROUND_FILE = "(delivery_request_id IS NOT NULL OR uploader_side IS NOT NULL)";

    public List<AttachmentDto> findByTicketId(long ticketId) {
        return findByTicketId(ticketId, true);
    }

    /** {@code includeRoundFiles} false leaves out every file linked to a delivery round (V236: the stored system
     * documents and the extra files such as slips), which carry prices and so are not for every role. */
    public List<AttachmentDto> findByTicketId(long ticketId, boolean includeRoundFiles) {
        return findByTicketId(ticketId, includeRoundFiles, true);
    }

    /** {@code includeDraftRoundFiles} false also leaves out the files of a DRAFT round, which is the sales side's private work. */
    public List<AttachmentDto> findByTicketId(long ticketId, boolean includeRoundFiles, boolean includeDraftRoundFiles) {
        return jdbc.query("""
            SELECT attachment_id, ticket_id, quotation_id, file_name,
                   attach_type, mime_type, file_size, uploaded_by, uploaded_at, delivery_request_id
              FROM sales.attachment
             WHERE ticket_id = :ticketId
               AND NOT EXISTS (SELECT 1 FROM sales.payment_slip ps WHERE ps.attachment_id = sales.attachment.attachment_id)
               AND attach_type IS DISTINCT FROM 'PAYMENT_SLIP_ADDRESS'
               AND (:includeRound OR NOT """ + ROUND_FILE + """
)
               AND (:includeDraft OR NOT EXISTS (SELECT 1 FROM sales.delivery_request r
                    WHERE r.delivery_request_id = sales.attachment.delivery_request_id AND r.status = 'DRAFT'))
             ORDER BY uploaded_at DESC
            """,
            Map.of("ticketId", ticketId, "includeRound", includeRoundFiles, "includeDraft", includeDraftRoundFiles),
            (rs, i) -> map(rs));
    }

    public boolean isPaymentSlip(long id) {
        return Boolean.TRUE.equals(jdbc.queryForObject(
            // a slip's address file (spec 0038) is guarded the same way, also once a correction stops using it
            "SELECT EXISTS (SELECT 1 FROM sales.payment_slip WHERE attachment_id = :id OR ai_address_attachment_id = :id)"
                + " OR EXISTS (SELECT 1 FROM sales.attachment WHERE attachment_id = :id AND attach_type = 'PAYMENT_SLIP_ADDRESS')",
            Map.of("id", id), Boolean.class));
    }

    public boolean isRoundFile(long id) {
        return Boolean.TRUE.equals(jdbc.queryForObject(
            "SELECT EXISTS (SELECT 1 FROM sales.attachment WHERE attachment_id = :id AND " + ROUND_FILE + ")",
            Map.of("id", id), Boolean.class));
    }

    /** The status of the delivery round this file belongs to, empty for a file that is not a round's. */
    public Optional<String> roundStatus(long id) {
        return jdbc.query("""
            SELECT r.status FROM sales.attachment a
              JOIN sales.delivery_request r ON r.delivery_request_id = a.delivery_request_id
             WHERE a.attachment_id = :id
            """, Map.of("id", id), (rs, n) -> rs.getString(1)).stream().findFirst();
    }

    public Optional<AttachmentDto> findById(long id) {
        try {
            return Optional.ofNullable(jdbc.queryForObject("""
                SELECT attachment_id, ticket_id, quotation_id, file_name,
                       attach_type, mime_type, file_size, uploaded_by, uploaded_at, delivery_request_id
                  FROM sales.attachment WHERE attachment_id = :id
                """,
                Map.of("id", id),
                (rs, i) -> map(rs)));
        } catch (EmptyResultDataAccessException e) {
            return Optional.empty();
        }
    }

    public String findFilePathById(long id) {
        try {
            return jdbc.queryForObject(
                "SELECT file_path FROM sales.attachment WHERE attachment_id = :id",
                Map.of("id", id), String.class);
        } catch (EmptyResultDataAccessException e) {
            return null;
        }
    }

    public boolean quotationBelongsToTicket(long quotationId, long ticketId) {
        return Boolean.TRUE.equals(jdbc.queryForObject(
            "SELECT EXISTS (SELECT 1 FROM sales.quotation WHERE quotation_id = :quotationId AND ticket_id = :ticketId)",
            new MapSqlParameterSource().addValue("quotationId", quotationId).addValue("ticketId", ticketId),
            Boolean.class));
    }

    public AttachmentDto save(long ticketId, Long quotationId, String fileName,
                              String filePath, String mimeType, Long fileSize,
                              String attachType, long uploadedBy) {
        return save(ticketId, quotationId, fileName, filePath, mimeType, fileSize, attachType, uploadedBy, null, null);
    }

    /** {@code deliveryRequestId} / {@code uploaderSide}: set for a file attached to a delivery round (V236), else null. */
    public AttachmentDto save(long ticketId, Long quotationId, String fileName,
                              String filePath, String mimeType, Long fileSize,
                              String attachType, long uploadedBy, Long deliveryRequestId, String uploaderSide) {
        GeneratedKeyHolder key = new GeneratedKeyHolder();
        jdbc.update("""
            INSERT INTO sales.attachment
                (ticket_id, quotation_id, file_name, file_path, mime_type,
                 file_size, attach_type, uploaded_by, delivery_request_id, uploader_side, uploaded_at)
            VALUES (:ticketId, :quotationId, :fileName, :filePath, :mimeType,
                    :fileSize, :attachType, :uploadedBy, :deliveryRequestId, :uploaderSide, clock_timestamp())
            """,
            new MapSqlParameterSource()
                .addValue("ticketId", ticketId)
                .addValue("quotationId", quotationId)
                .addValue("fileName", fileName)
                .addValue("filePath", filePath)
                .addValue("mimeType", mimeType)
                .addValue("fileSize", fileSize)
                .addValue("attachType", attachType)
                .addValue("uploadedBy", uploadedBy)
                .addValue("deliveryRequestId", deliveryRequestId)
                .addValue("uploaderSide", uploaderSide),
            key, new String[]{"attachment_id"});
        return findById(key.getKey().longValue()).orElseThrow();
    }

    public void delete(long id) {
        jdbc.update("DELETE FROM sales.attachment WHERE attachment_id = :id", Map.of("id", id));
    }

    /** Whether a deposit notice, remaining invoice or payment (a reversed one keeps its history) names this file as its Express AI document. */
    public boolean backsNoticeAi(long attachmentId) {
        return Boolean.TRUE.equals(jdbc.queryForObject("""
            SELECT EXISTS (SELECT 1 FROM sales.deposit_notice WHERE ai_attachment_id = :id)
                OR EXISTS (SELECT 1 FROM sales.remaining_invoice WHERE ai_attachment_id = :id)
                OR EXISTS (SELECT 1 FROM sales.payment_receipt_all WHERE ai_attachment_id = :id)
            """, Map.of("id", attachmentId), Boolean.class));
    }

    /** CommissionService#createFromDeal registers ONE physical file into TWO independent registries that share
     * nothing but the file's path — this table and hr.file_attachment. */
    public boolean backsLiveCommission(String filePath) {
        if (filePath == null || filePath.isBlank()) {
            return false;
        }
        Boolean value = jdbc.queryForObject("""
            SELECT EXISTS (
                SELECT 1
                  FROM hr.file_attachment fa
                  JOIN sales.invoice_details inv ON inv.invoice_attachment_id = fa.attachment_id
                  JOIN sales.commission_record cr ON cr.invoice_id = inv.invoice_id
                 WHERE fa.file_path = :filePath
                   AND cr.status NOT IN ('VOID', 'REJECTED')
            )
            """, Map.of("filePath", filePath), Boolean.class);
        return Boolean.TRUE.equals(value);
    }

    private AttachmentDto map(java.sql.ResultSet rs) throws java.sql.SQLException {
        long qidRaw = rs.getLong("quotation_id");
        Long qid = rs.wasNull() ? null : qidRaw;
        long fsRaw = rs.getLong("file_size");
        Long fs = rs.wasNull() ? null : fsRaw;
        long drRaw = rs.getLong("delivery_request_id");
        Long dr = rs.wasNull() ? null : drRaw;
        return new AttachmentDto(
            rs.getLong("attachment_id"),
            rs.getLong("ticket_id"),
            qid,
            rs.getString("file_name"),
            rs.getString("attach_type"),
            rs.getString("mime_type"),
            fs,
            rs.getLong("uploaded_by"),
            rs.getTimestamp("uploaded_at").toInstant(),
            dr);
    }
}
