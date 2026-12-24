-- V301: order before the deposit, by CEO approval (docs/specs/0034-import-request-waits-for-deposit.md).
-- On a deal whose deposit policy is REQUIRED an import request waits for the confirmed deposit, unless the CEO approved
-- that deal here. Same shape as sales.deposit_waiver_request (V260); the deposit stays owed. V300 is left to request 138.
--
-- Rollback: DROP TABLE sales.ir_before_deposit_request; DELETE FROM flyway_schema_history WHERE version = '301'.

CREATE TABLE sales.ir_before_deposit_request (
    request_id    BIGSERIAL PRIMARY KEY,
    ticket_id     BIGINT NOT NULL REFERENCES sales.ticket(ticket_id) ON DELETE CASCADE,
    reason        VARCHAR(2000) NOT NULL,
    status        VARCHAR(10) NOT NULL DEFAULT 'PENDING'
                  CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED')),
    requested_by  BIGINT NOT NULL REFERENCES hr.employee(employee_id),
    requested_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    decided_by    BIGINT REFERENCES hr.employee(employee_id),
    decided_at    TIMESTAMPTZ,
    decision_note VARCHAR(2000)
);
CREATE INDEX idx_ir_before_deposit_ticket ON sales.ir_before_deposit_request(ticket_id);
CREATE UNIQUE INDEX uq_ir_before_deposit_pending ON sales.ir_before_deposit_request(ticket_id) WHERE status = 'PENDING';
CREATE UNIQUE INDEX uq_ir_before_deposit_approved ON sales.ir_before_deposit_request(ticket_id) WHERE status = 'APPROVED';
