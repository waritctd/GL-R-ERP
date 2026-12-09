package th.co.glr.hr.importtreasury;

import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.support.GeneratedKeyHolder;
import org.springframework.stereotype.Repository;
import th.co.glr.hr.importtreasury.ImportTreasuryDtos.FactoryFileDto;
import th.co.glr.hr.importtreasury.ImportTreasuryDtos.FileLocation;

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

    public record FactoryRow(long id, String name, String country) {
    }

    public List<FactoryRow> factories() {
        return jdbc.query("SELECT factory_id, name, country FROM price_catalog.factories ORDER BY name",
            (rs, i) -> new FactoryRow(rs.getLong(1), rs.getString(2), rs.getString(3)));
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

    public long insertAttachment(long factoryId, String fileName, String storageKey, String mime, long size, long by) {
        GeneratedKeyHolder key = new GeneratedKeyHolder();
        jdbc.update("""
            INSERT INTO hr.file_attachment (domain, owner_id, file_name, file_path, mime_type, file_size, uploaded_by)
            VALUES ('factory_file', :f, :n, :p, :m, :s, :u)
            """, new MapSqlParameterSource().addValue("f", factoryId).addValue("n", fileName).addValue("p", storageKey)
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
}
