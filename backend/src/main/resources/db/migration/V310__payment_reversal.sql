-- Reverse a payment (drawing UP1, owner rulings 2026-12-27). A reversed receipt is kept, never deleted.
--
-- The table keeps every row under a new name. sales.payment_receipt becomes a view of the rows that still count, so every
-- reader that sums or lists money ignores reversed ones, including an older app build after a rollback. The view is
-- updatable: inserts, updates and deletes through it work as before.
--
-- NOTE for later migrations: ALTER TABLE goes to sales.payment_receipt_all, and a new column also needs the view
-- re-created (CREATE OR REPLACE VIEW ... SELECT *), because a view keeps the columns it was made with.
ALTER TABLE sales.payment_receipt RENAME TO payment_receipt_all;

ALTER TABLE sales.payment_receipt_all
    ADD COLUMN reversed_at     TIMESTAMPTZ,
    ADD COLUMN reversed_by     BIGINT REFERENCES hr.employee (employee_id),
    ADD COLUMN reversal_reason VARCHAR(30),
    ADD COLUMN reversal_note   TEXT,
    ADD CONSTRAINT chk_payment_receipt_reversal CHECK (
        (reversed_at IS NULL) = (reversed_by IS NULL) AND (reversed_at IS NULL) = (reversal_reason IS NULL));

CREATE VIEW sales.payment_receipt AS
    SELECT * FROM sales.payment_receipt_all WHERE reversed_at IS NULL;

-- A reversed receipt frees its document numbers, so the same slip or Express document can be recorded again, correctly.
DROP INDEX sales.ux_payment_receipt_ref;
CREATE UNIQUE INDEX ux_payment_receipt_ref
    ON sales.payment_receipt_all (ticket_id, receipt_ref)
    WHERE receipt_ref IS NOT NULL AND reversed_at IS NULL;

DROP INDEX sales.ux_payment_receipt_express_link;
CREATE UNIQUE INDEX ux_payment_receipt_express_link
    ON sales.payment_receipt_all (upper(btrim(express_doc_no)))
    WHERE express_doc_no IS NOT NULL AND reversed_at IS NULL;

DROP INDEX sales.ux_payment_receipt_express_ref;
CREATE UNIQUE INDEX ux_payment_receipt_express_ref
    ON sales.payment_receipt_all (upper(btrim(receipt_ref)))
    WHERE source = 'EXPRESS' AND reversed_at IS NULL;

-- The history event of a reversal.
ALTER TABLE sales.ticket_event DROP CONSTRAINT IF EXISTS chk_event_kind;
ALTER TABLE sales.ticket_event ADD CONSTRAINT chk_event_kind CHECK (kind IN (
    'CREATED','SUBMITTED','PICKED_UP','PRICE_PROPOSED','APPROVED','REJECTED',
    'QUOTATION_ISSUED','COMMENTED','CLOSED','CANCELLED','EDITED',
    'DOCUMENT_ISSUED','REVISION_REQUESTED','PRICE_REVISED',
    'CUSTOMER_CONFIRMED','DEPOSIT_NOTICE_ISSUED','DEPOSIT_PAID',
    'IR_ISSUED','IR_SENT','SHIPPING','GOODS_RECEIVED',
    'AWAITING_FINAL_PAYMENT','FULLY_PAID','PRICE_OVERRIDDEN',
    'STAGE_CHANGED','MARKED_LOST','REOPENED',
    'ON_HOLD','DORMANT','RESUMED','POLICY_CHANGED',
    'QUOTATION_SENT','QUOTATION_ACCEPTED','QUOTATION_REJECTED',
    'PAYMENT_RECORDED','BILLING_UPDATED',
    'STOCK_RESERVED','DELIVERY_RECORDED','DELIVERY_COMPLETED',
    'CLOSE_CONFIRMED','CLOSE_CONFIRM_REVOKED',
    'ORDER_CONFIRMED_FROM_QUOTATION',
    'DEAL_QUOTATION_REORDERED',
    'DEAL_QUOTATION_SUPERSEDED',
    'IMPORT_STEP_ADVANCED',
    'IMPORT_REQUEST_EMAIL_SENT',
    'DEAL_PROMOTED_FROM_QUOTATION',
    'DEAL_PARTY_ADDED',
    'BID_OUTCOME_RECORDED',
    'DEAL_SPLIT_FROM_PARENT',
    'DEAL_MERGED_INTO',
    'PROCUREMENT_SOURCE_DECIDED',
    'ORDER_CONFIRMATION_UNDONE',
    'ADD_ON_ORDER_CREATED',
    'DELIVERY_REQUEST_SENT','DELIVERY_REQUEST_RETURNED','DELIVERY_REQUEST_FORWARDED','TAX_INVOICE_CONFIRMED','TAX_INVOICE_VOIDED','TAX_INVOICE_FILE_REPLACED',
    'LINE_NOT_DELIVERED','LINE_NOT_DELIVERED_CLEARED',
    'BID_OUTCOME_UNDONE',
    'BID_WINNER_UNDONE',
    'DELIVERY_STATUS_CHANGED','DELIVERY_CANCELLED','DELIVERY_DOC_CORRECTED',
    'DELIVERY_CUSTOMER_CODE_SET',
    'DELIVERY_TRIP_CHANGED','DELIVERY_PROOF_CHANGED',
    'CANCEL_UNDONE',
    'PAYMENT_REVERSED'
)) NOT VALID;
ALTER TABLE sales.ticket_event VALIDATE CONSTRAINT chk_event_kind;
