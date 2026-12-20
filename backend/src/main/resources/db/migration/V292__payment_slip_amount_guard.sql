-- A confirmed slip follows the amount accounting actually received, and sales or accounting can correct a slip's amount.
-- submitted_amount keeps what sales typed the first time the slip's amount is moved by a confirm or a deposit edit.
-- Forward only. Rollback: DROP TABLE sales.payment_slip_amount_edit; ALTER TABLE sales.payment_slip DROP COLUMN submitted_amount.
ALTER TABLE sales.payment_slip ADD COLUMN submitted_amount NUMERIC(14,2) CHECK (submitted_amount > 0);

COMMENT ON COLUMN sales.payment_slip.submitted_amount IS
  'What sales typed, kept when a confirm or a deposit edit moved the slip to the received amount. Set once, never overwritten. NULL = never moved that way.';

CREATE TABLE sales.payment_slip_amount_edit (
    edit_id    BIGSERIAL PRIMARY KEY,
    slip_id    BIGINT NOT NULL REFERENCES sales.payment_slip (slip_id) ON DELETE CASCADE,
    edited_by  BIGINT NOT NULL REFERENCES hr.employee (employee_id),
    edited_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    old_amount NUMERIC(14,2) NOT NULL CHECK (old_amount > 0),
    new_amount NUMERIC(14,2) NOT NULL CHECK (new_amount > 0),
    source     TEXT NOT NULL CHECK (source IN ('SENDER', 'RECORDER', 'CONFIRM', 'DEPOSIT_EDIT'))
);

CREATE INDEX ix_payment_slip_amount_edit_slip ON sales.payment_slip_amount_edit (slip_id);
