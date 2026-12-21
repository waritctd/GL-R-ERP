-- V268: delivery status of a round and its insert-only history (spec 0015 slice S2, AC-4 to AC-6). ship_status is null until
-- someone picks one; ship_remark is the remark for the drivers. Every accepted change, document correction and cancel is one row
-- in delivery_request_event, never updated. chk_event_kind re-declared (V263's list plus the three delivery notice kinds).
--
-- Rollback: DROP TABLE sales.delivery_request_event; DROP FUNCTION sales.delivery_request_event_refuse_update(); ALTER TABLE sales.delivery_request DROP COLUMN ship_status, DROP COLUMN ship_remark;
-- delete the three new ticket_event kinds and re-declare chk_event_kind as V263 did.

ALTER TABLE sales.delivery_request
    ADD COLUMN ship_status TEXT
        CONSTRAINT chk_delivery_request_ship_status CHECK (ship_status IN
            ('BY_ROUND','PICKUP_WAREHOUSE','PICKUP_SHOWROOM','DOC_CORRECTED','CANCELLED','OTHER')),
    ADD COLUMN ship_remark TEXT
        CONSTRAINT chk_delivery_request_ship_remark CHECK (char_length(ship_remark) <= 500);

COMMENT ON COLUMN sales.delivery_request.ship_status IS 'Delivery status chosen for the round; null when not chosen yet.';
COMMENT ON COLUMN sales.delivery_request.ship_remark IS 'Remark for the drivers, at most 500 characters.';

CREATE TABLE sales.delivery_request_event (
    event_id            BIGSERIAL PRIMARY KEY,
    delivery_request_id BIGINT NOT NULL REFERENCES sales.delivery_request(delivery_request_id) ON DELETE CASCADE,
    kind                TEXT NOT NULL
        CONSTRAINT chk_delivery_request_event_kind CHECK (kind IN ('STATUS_SET','DOC_CORRECTION','CANCEL')),
    ship_status         TEXT
        CONSTRAINT chk_delivery_request_event_status CHECK (ship_status IN
            ('BY_ROUND','PICKUP_WAREHOUSE','PICKUP_SHOWROOM','DOC_CORRECTED','CANCELLED','OTHER')),
    reason              TEXT
        CONSTRAINT chk_delivery_request_event_reason CHECK (char_length(reason) BETWEEN 5 AND 1000),
    actor_id            BIGINT NOT NULL REFERENCES hr.employee(employee_id),
    actor_name          TEXT NOT NULL,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_delivery_request_event_round ON sales.delivery_request_event(delivery_request_id, created_at);

-- Insert only: an UPDATE is refused. (A DELETE still follows the round it belongs to, which can itself be removed when sales undoes an order confirmation.)
CREATE FUNCTION sales.delivery_request_event_refuse_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'sales.delivery_request_event is insert only';
END $$;
CREATE TRIGGER trg_delivery_request_event_insert_only BEFORE UPDATE ON sales.delivery_request_event
    FOR EACH ROW EXECUTE FUNCTION sales.delivery_request_event_refuse_update();

COMMENT ON TABLE sales.delivery_request_event IS 'Insert-only history of a round''s delivery status changes, document corrections and cancel.';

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
    'DELIVERY_STATUS_CHANGED','DELIVERY_CANCELLED','DELIVERY_DOC_CORRECTED'
)) NOT VALID;
ALTER TABLE sales.ticket_event VALIDATE CONSTRAINT chk_event_kind;
