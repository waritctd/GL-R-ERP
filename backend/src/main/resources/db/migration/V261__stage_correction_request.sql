-- V261: the rep asks to bring an old deal up to its real stage (or real rep), a sales manager or the CEO decides
-- (docs/specs/0009-stage-correction-request.md). One open request per deal.
--
-- Rollback: DROP TABLE sales.stage_correction_request; DELETE FROM flyway_schema_history WHERE version = '261';

CREATE TABLE sales.stage_correction_request (
    request_id    BIGSERIAL PRIMARY KEY,
    ticket_id     BIGINT NOT NULL REFERENCES sales.ticket(ticket_id) ON DELETE CASCADE,
    kase          VARCHAR(1) NOT NULL CHECK (kase IN ('A', 'B', 'C', 'D', 'E')),
    from_stage    VARCHAR(40) NOT NULL,
    to_stage      VARCHAR(40) NOT NULL,
    from_owner_id BIGINT NOT NULL REFERENCES hr.employee(employee_id),
    to_owner_id   BIGINT REFERENCES hr.employee(employee_id),
    reason        VARCHAR(2000) NOT NULL,
    status        VARCHAR(10) NOT NULL DEFAULT 'PENDING'
                  CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'REVERTED')),
    requested_by  BIGINT NOT NULL REFERENCES hr.employee(employee_id),
    requested_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    decided_by    BIGINT REFERENCES hr.employee(employee_id),
    decided_at    TIMESTAMPTZ,
    decision_note VARCHAR(2000),
    CHECK ((kase = 'D') = (to_owner_id IS NOT NULL))
);
CREATE INDEX idx_stage_correction_ticket ON sales.stage_correction_request(ticket_id);
CREATE UNIQUE INDEX uq_stage_correction_pending ON sales.stage_correction_request(ticket_id) WHERE status = 'PENDING';
