-- V260: the rep asks for no deposit, a sales manager or the CEO decides (docs/specs/0007-deposit-waiver-request.md).
-- One open request per deal. V259 belongs to the partial delivery work.
--
-- Rollback: DROP TABLE sales.deposit_waiver_request; DELETE FROM flyway_schema_history WHERE version = '260'.

CREATE TABLE sales.deposit_waiver_request (
    request_id    BIGSERIAL PRIMARY KEY,
    ticket_id     BIGINT NOT NULL REFERENCES sales.ticket(ticket_id) ON DELETE CASCADE,
    reason        VARCHAR(2000) NOT NULL,
    status        VARCHAR(10) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
    requested_by  BIGINT NOT NULL REFERENCES hr.employee(employee_id),
    requested_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    decided_by    BIGINT REFERENCES hr.employee(employee_id),
    decided_at    TIMESTAMPTZ,
    decision_note VARCHAR(2000)
);
CREATE INDEX idx_deposit_waiver_ticket ON sales.deposit_waiver_request(ticket_id);
CREATE UNIQUE INDEX uq_deposit_waiver_pending ON sales.deposit_waiver_request(ticket_id) WHERE status = 'PENDING';
