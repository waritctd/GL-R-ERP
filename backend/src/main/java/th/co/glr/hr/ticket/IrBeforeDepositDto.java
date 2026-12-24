package th.co.glr.hr.ticket;

import java.time.Instant;

/** The deal's latest request to order before the deposit is in (V301, docs/specs/0034).
 * {@code status}: PENDING, APPROVED, REJECTED or CANCELLED. */
public record IrBeforeDepositDto(long id, String status, String reason, long requestedBy, String requestedByName,
                                 Instant requestedAt, String decidedByName, Instant decidedAt, String decisionNote) {}
