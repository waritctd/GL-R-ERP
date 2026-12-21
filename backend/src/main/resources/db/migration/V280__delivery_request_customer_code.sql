-- V280: the accounting customer code (รหัสลูกค้า) on each delivery request (spec 0022). One customer can have several codes,
-- so the code lives on the round, not only on the customer. Optional at every step: nothing ever waits for it.
-- customer_code_set_by / _set_at: who last picked or cleared it and when (null for the rounds filled by the backfill below).
-- accounting_code gains the branch and who created a row, for the codes the warehouse manager or Sales Support add.
-- Every change is one sales.ticket_event row of kind DELIVERY_CUSTOMER_CODE_SET (old code -> new code in the message), so
-- chk_event_kind is re-declared in full (V268's list plus the new kind).
--
-- Backfill: imported rounds carry the code only in their note, as " · รหัสลูกค้า <code>". The column is set where that code
-- is in the register (exactly, else case-insensitively when only one register row matches); the note is left as it is.
--
-- Rollback: ALTER TABLE sales.delivery_request DROP COLUMN customer_code, DROP COLUMN customer_code_set_by,
-- DROP COLUMN customer_code_set_at; ALTER TABLE customers.accounting_code DROP COLUMN branch, DROP COLUMN created_by;
-- delete the DELIVERY_CUSTOMER_CODE_SET ticket events and re-declare chk_event_kind as V268 did.

ALTER TABLE customers.accounting_code
    ADD COLUMN branch     VARCHAR(100),
    ADD COLUMN created_by BIGINT REFERENCES hr.employee (employee_id);
COMMENT ON COLUMN customers.accounting_code.branch IS 'branch as accounting files it (optional)';
COMMENT ON COLUMN customers.accounting_code.created_by IS 'who added the code in the portal; null for the codes loaded from the register';

ALTER TABLE sales.delivery_request
    ADD COLUMN customer_code        VARCHAR(20) REFERENCES customers.accounting_code (code),
    ADD COLUMN customer_code_set_by BIGINT REFERENCES hr.employee (employee_id),
    ADD COLUMN customer_code_set_at TIMESTAMPTZ;
COMMENT ON COLUMN sales.delivery_request.customer_code IS 'accounting customer code (รหัสลูกค้า) of this round; optional, never required';
COMMENT ON COLUMN sales.delivery_request.customer_code_set_by IS 'who last set or cleared customer_code; null when the backfill set it';
COMMENT ON COLUMN sales.delivery_request.customer_code_set_at IS 'when customer_code was last set or cleared';

CREATE INDEX idx_delivery_request_customer_code ON sales.delivery_request (customer_code) WHERE customer_code IS NOT NULL;

UPDATE sales.delivery_request r
   SET customer_code = a.code
  FROM customers.accounting_code a
 WHERE r.customer_code IS NULL
   AND r.note LIKE '%รหัสลูกค้า%'
   AND a.code = substring(r.note FROM 'รหัสลูกค้า\s+([^\s·]+)');

UPDATE sales.delivery_request r
   SET customer_code = m.code
  FROM (SELECT upper(code) AS key, min(code) AS code FROM customers.accounting_code GROUP BY upper(code) HAVING count(*) = 1) m
 WHERE r.customer_code IS NULL
   AND r.note LIKE '%รหัสลูกค้า%'
   AND m.key = upper(substring(r.note FROM 'รหัสลูกค้า\s+([^\s·]+)'));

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
    'DELIVERY_CUSTOMER_CODE_SET'
)) NOT VALID;
ALTER TABLE sales.ticket_event VALIDATE CONSTRAINT chk_event_kind;
