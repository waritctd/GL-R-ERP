-- V257: what a bid result (บันทึกผลประมูล) changed, so it can be undone (docs/specs/0005-undo-bid-outcome.md).
-- outcome_id is the event_id of the result's BID_OUTCOME_RECORDED event. A result recorded before this migration has no
-- row until it is undone. No backfill. chk_event_kind re-declared (V240's list plus BID_OUTCOME_UNDONE).
--
-- Rollback: DROP TABLE sales.bid_outcome_party, sales.bid_outcome; delete BID_OUTCOME_UNDONE events and re-declare
-- chk_event_kind as V240 did; DELETE FROM flyway_schema_history WHERE version = '257'.

CREATE TABLE sales.bid_outcome (
    outcome_id                 BIGINT PRIMARY KEY,
    ticket_id                  BIGINT NOT NULL REFERENCES sales.ticket(ticket_id) ON DELETE CASCADE,
    recorded_by                BIGINT REFERENCES hr.employee(employee_id),
    recorded_at                TIMESTAMPTZ,
    bill_to_customer_id_before BIGINT,
    bill_to_name_before        VARCHAR(255),
    bill_to_contact_id_before  BIGINT,
    title_before               VARCHAR(255),
    headline_party_id_before   BIGINT,
    undone_at                  TIMESTAMPTZ,
    undone_by                  BIGINT REFERENCES hr.employee(employee_id),
    undo_reason                VARCHAR(500)
);
CREATE INDEX idx_bid_outcome_ticket ON sales.bid_outcome(ticket_id);

CREATE TABLE sales.bid_outcome_party (
    outcome_id                BIGINT NOT NULL REFERENCES sales.bid_outcome(outcome_id) ON DELETE CASCADE,
    party_id                  BIGINT NOT NULL REFERENCES sales.deal_party(party_id) ON DELETE CASCADE,
    role                      VARCHAR(20) NOT NULL CHECK (role IN ('PRIMARY', 'SPLIT_WINNER', 'OTHER')),
    status_before             VARCHAR(20) NOT NULL,
    not_awarded_reason_before VARCHAR(40),
    child_ticket_id           BIGINT REFERENCES sales.ticket(ticket_id) ON DELETE CASCADE,
    PRIMARY KEY (outcome_id, party_id)
);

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
    'BID_OUTCOME_UNDONE'
)) NOT VALID;
ALTER TABLE sales.ticket_event VALIDATE CONSTRAINT chk_event_kind;
