-- Spec 0037 (#165): money received without a deposit notice or remaining invoice can hold the Express AI number, date and file
-- itself. Nothing is backfilled. An older app build ignores the new columns.
ALTER TABLE sales.payment_receipt_all
    ADD COLUMN ai_number        VARCHAR(60),
    ADD COLUMN ai_date          DATE,
    ADD COLUMN ai_attachment_id BIGINT;

-- a view keeps the columns it was made with (see V310)
CREATE OR REPLACE VIEW sales.payment_receipt AS
    SELECT * FROM sales.payment_receipt_all WHERE reversed_at IS NULL;

ALTER TABLE sales.notice_ai_event DROP CONSTRAINT notice_ai_event_notice_kind_check;
ALTER TABLE sales.notice_ai_event ADD CONSTRAINT notice_ai_event_notice_kind_check
    CHECK (notice_kind IN ('DEPOSIT', 'REMAINING', 'RECEIPT'));
