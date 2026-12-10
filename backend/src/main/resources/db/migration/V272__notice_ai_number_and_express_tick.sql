-- V272: S9 of spec 0015. An Express AI number (number, date, file) on a deposit notice and a remaining invoice,
-- an insert-only history of every save, and the "done in Express" tick on a received payment.
-- Rollback: ALTER TABLE sales.payment_receipt DROP COLUMN express_done_by, DROP COLUMN express_done_at;
--           DROP TABLE sales.notice_ai_event;
--           ALTER TABLE sales.remaining_invoice DROP COLUMN ai_attachment_id, DROP COLUMN ai_date, DROP COLUMN ai_number;
--           ALTER TABLE sales.deposit_notice DROP COLUMN ai_attachment_id, DROP COLUMN ai_date, DROP COLUMN ai_number;
--           DELETE FROM hr.flyway_schema_history WHERE version = '272';  (so Flyway applies it again, not 'missing')

ALTER TABLE sales.deposit_notice
    ADD COLUMN ai_number        VARCHAR(60),
    ADD COLUMN ai_date          DATE,
    ADD COLUMN ai_attachment_id BIGINT;

ALTER TABLE sales.remaining_invoice
    ADD COLUMN ai_number        VARCHAR(60),
    ADD COLUMN ai_date          DATE,
    ADD COLUMN ai_attachment_id BIGINT;

CREATE TABLE sales.notice_ai_event (
    event_id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    notice_kind      VARCHAR(10) NOT NULL CHECK (notice_kind IN ('DEPOSIT', 'REMAINING')),
    notice_id        BIGINT NOT NULL,
    ai_number        VARCHAR(60),
    ai_date          DATE,
    ai_attachment_id BIGINT,
    actor_id         BIGINT NOT NULL,
    actor_name       TEXT NOT NULL,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ix_notice_ai_event_notice ON sales.notice_ai_event(notice_kind, notice_id);
CREATE INDEX ix_deposit_notice_ai_number ON sales.deposit_notice(ai_number) WHERE ai_number IS NOT NULL;
CREATE INDEX ix_remaining_invoice_ai_number ON sales.remaining_invoice(ai_number) WHERE ai_number IS NOT NULL;

ALTER TABLE sales.payment_receipt
    ADD COLUMN express_done_at TIMESTAMPTZ,
    ADD COLUMN express_done_by BIGINT REFERENCES hr.employee(employee_id);
