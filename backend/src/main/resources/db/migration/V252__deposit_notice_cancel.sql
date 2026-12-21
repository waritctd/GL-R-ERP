-- #77: an ISSUED deposit notice made from the wrong quotation can be cancelled (status CANCELLED, no schema CHECK on
-- status). The number stays and is never reused; the reason, who and when are kept on the row.
ALTER TABLE sales.deposit_notice
    ADD COLUMN cancel_reason     TEXT,
    ADD COLUMN cancelled_at      TIMESTAMPTZ,
    ADD COLUMN cancelled_by_id   BIGINT REFERENCES hr.employee(employee_id),
    ADD COLUMN cancelled_by_name VARCHAR(200);
