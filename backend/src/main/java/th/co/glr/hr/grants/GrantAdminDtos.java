package th.co.glr.hr.grants;

import java.time.OffsetDateTime;
import java.util.List;

/** Wire shapes of the rights screen (spec 0015 S6). */
public final class GrantAdminDtos {
    private GrantAdminDtos() {
    }

    /** One row of the people list. {@code capabilities} are the ones held now, from the table or the old flag. */
    public record PersonRow(long employeeId, String name, String position, List<String> capabilities) {
    }

    /** One capability of one person: {@code active} is table-or-flag; the other fields come from the active grant row. */
    public record CapabilityState(String capability, boolean active, OffsetDateTime grantedAt, String grantedByName, String note) {
    }

    /** {@code action} is GRANTED or REVOKED; {@code byName} null means the system (backfill). */
    public record HistoryEntry(String capability, String action, OffsetDateTime at, String byName, String note) {
    }

    public record PersonDetail(long employeeId, String name, String position, List<CapabilityState> capabilities,
                               List<HistoryEntry> history) {
    }

    /** Give either a list of capabilities or the named set (SALES_OPERATIONS). */
    public record GrantRequest(List<String> capabilities, String set, String note) {
    }
}
