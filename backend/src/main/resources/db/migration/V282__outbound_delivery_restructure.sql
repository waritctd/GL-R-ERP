-- V282: problem request #127, the warehouse's restructure of ส่งของออก and รอบรถ (spec 0023).
--
-- delivery_trip: a รอบรถ is now made from the บันทึกข้อมูลการจัดส่ง form, which has no สายส่ง, so route becomes optional.
--   vehicle_type is one of the seven vehicles the warehouse picks from; driver is free text (an employee or an outsourced
--   driver). vehicle stays the older free-text line and is left empty on a trip made from the form; every screen that
--   names the plan (the job's จะส่งถึงลูกค้า card, the trip dialog, the LINE text) reads vehicle_type and driver themselves.
-- delivery_trip_round.other_docs: เอกสารอื่น ๆ, document numbers the warehouse types for a job on a รอบรถ (a รอบรถ does not
--   always deliver against a tax invoice). Stored on each round row of that job on that trip.
-- delivery_request_event: four kinds for what happens to a round on a รอบรถ (planned, delayed, edited, cancelled) and two for
--   a wrong proof of delivery being replaced or removed. The removed file is kept (its attach_type becomes
--   DELIVERY_PROOF_REMOVED), never deleted.
-- chk_event_kind re-declared in full (V280's list plus DELIVERY_TRIP_CHANGED and DELIVERY_PROOF_CHANGED).
--
-- Rollback: delete the two new ticket_event kinds and re-declare chk_event_kind as V280 did; delete delivery_request_event
-- rows of the six new kinds and re-declare chk_delivery_request_event_kind as V268 did; ALTER TABLE sales.delivery_trip_round
-- DROP COLUMN other_docs; ALTER TABLE sales.delivery_trip DROP COLUMN vehicle_type, DROP COLUMN driver; set a route on the
-- trips without one, then ALTER COLUMN route SET NOT NULL; set attach_type back to DELIVERY_PROOF where it is
-- DELIVERY_PROOF_REMOVED.

ALTER TABLE sales.delivery_trip
    ALTER COLUMN route DROP NOT NULL,
    ADD COLUMN vehicle_type VARCHAR(40)
        CONSTRAINT chk_delivery_trip_vehicle_type CHECK (vehicle_type IN (
            'รถมอไซค์', 'รถกระบะ (บริษัท)', 'รถกระบะ (รถจ้าง)', 'รถ 6 ล้อ (ธรรมดา)', 'รถ 6 ล้อเฮี๊ยบ',
            'รถ 10 ล้อ (ธรรมดา)', 'รถ 10 ล้อเฮี๊ยบ')),
    ADD COLUMN driver VARCHAR(120);
COMMENT ON COLUMN sales.delivery_trip.vehicle_type IS 'ประเภทรถ, one of seven; null on the trips made before V282';
COMMENT ON COLUMN sales.delivery_trip.driver IS 'คนขับ as typed (an employee or an outsourced driver); optional';

ALTER TABLE sales.delivery_trip_round
    ADD COLUMN other_docs VARCHAR(500);
COMMENT ON COLUMN sales.delivery_trip_round.other_docs IS 'เอกสารอื่น ๆ typed by the warehouse for this job on this trip';

ALTER TABLE sales.delivery_request_event DROP CONSTRAINT chk_delivery_request_event_kind;
ALTER TABLE sales.delivery_request_event ADD CONSTRAINT chk_delivery_request_event_kind CHECK (kind IN (
    'STATUS_SET','DOC_CORRECTION','CANCEL',
    'TRIP_PLANNED','TRIP_DELAYED','TRIP_EDITED','TRIP_CANCELLED',
    'PROOF_REPLACED','PROOF_REMOVED'));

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
    'DELIVERY_TRIP_CHANGED','DELIVERY_PROOF_CHANGED'
)) NOT VALID;
ALTER TABLE sales.ticket_event VALIDATE CONSTRAINT chk_event_kind;
