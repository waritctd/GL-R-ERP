-- Spec 0006: account records customer money only from an attached payment slip.
-- Forward only. Rollback: DROP TABLE sales.payment_slip.
CREATE TABLE sales.payment_slip (
    slip_id       BIGSERIAL PRIMARY KEY,
    ticket_id     BIGINT NOT NULL REFERENCES sales.ticket (ticket_id) ON DELETE CASCADE,
    attachment_id BIGINT NOT NULL UNIQUE REFERENCES sales.attachment (attachment_id) ON DELETE CASCADE,
    amount        NUMERIC(14,2) NOT NULL CHECK (amount > 0),
    transfer_date DATE NOT NULL,
    note          TEXT,
    status        TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'CONFIRMED', 'RETURNED', 'WITHDRAWN')),
    submitted_by  BIGINT NOT NULL REFERENCES hr.employee (employee_id),
    submitted_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    decided_by    BIGINT REFERENCES hr.employee (employee_id),
    decided_at    TIMESTAMPTZ,
    return_reason TEXT,
    receipt_id    BIGINT REFERENCES sales.payment_receipt (receipt_id) ON DELETE SET NULL,
    CHECK (status <> 'RETURNED' OR return_reason IS NOT NULL)
);

CREATE INDEX ix_payment_slip_ticket ON sales.payment_slip (ticket_id);
CREATE INDEX ix_payment_slip_pending ON sales.payment_slip (ticket_id) WHERE status = 'PENDING';
CREATE INDEX ix_payment_slip_receipt ON sales.payment_slip (receipt_id);
