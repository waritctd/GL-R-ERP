package th.co.glr.hr.ticket;

import java.time.Instant;

/** The deal's latest request for no deposit (V260). {@code status}: PENDING, APPROVED or REJECTED. */
public record DepositWaiverDto(long id, String status, String reason, long requestedBy, String requestedByName,
                               Instant requestedAt, String decidedByName, Instant decidedAt, String decisionNote) {}
