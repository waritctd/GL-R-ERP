package th.co.glr.hr.ticket;

import java.time.Instant;

/** The deal's latest request to correct its stage or rep (V261). {@code kase}: A, B, C, D or E. */
public record StageCorrectionDto(long id, String status, String kase, String fromStage, String toStage,
                                 long fromOwnerId, Long toOwnerId, String toOwnerName, String reason,
                                 long requestedBy, String requestedByName, Instant requestedAt,
                                 String decidedByName, Instant decidedAt, String decisionNote) {}
