-- V287: the warehouse manager can undo a recorded delivery (request #141, owner ruling 2026-12-16, spec 0026).
--
-- An undone record is moved out of sales.delivery_record into its own archive, so every reader of delivery_record (remaining
-- quantity, round value, weekly report, job path, payment terms due date, the report export) stops counting it without each
-- one having to remember a void flag. The archive keeps what was undone (the record, its lines) plus who undid it and when.
-- delivery_record gets the two facts a record changes on the deal, stored when it is made, so an undo restores what was there
-- before. Older records have none; the undo derives them from the deal's history and remaining records.
-- delivery_request_event: one kind more, DELIVERY_UNDONE.
--
-- Rollback: drop both archive tables, drop the two columns, re-declare chk_delivery_request_event_kind as V282 did.

ALTER TABLE sales.delivery_record
    ADD COLUMN prev_fulfillment_status TEXT,
    ADD COLUMN prev_sales_stage        TEXT;
COMMENT ON COLUMN sales.delivery_record.prev_fulfillment_status IS 'the deal''s fulfillment_status before this record; null on records made before V287';
COMMENT ON COLUMN sales.delivery_record.prev_sales_stage IS 'the deal''s sales_stage before this record; null on records made before V287';

CREATE TABLE sales.delivery_record_undone (
    delivery_id             BIGINT PRIMARY KEY,
    ticket_id               BIGINT       NOT NULL REFERENCES sales.ticket (ticket_id),
    source                  VARCHAR(20)  NOT NULL,
    delivered_at            TIMESTAMPTZ  NOT NULL,
    delivered_by            BIGINT       NOT NULL REFERENCES hr.employee (employee_id),
    note                    TEXT,
    created_at              TIMESTAMPTZ  NOT NULL,
    recipient_name          VARCHAR(255),
    delivery_request_id     BIGINT REFERENCES sales.delivery_request (delivery_request_id),
    no_invoice_note         VARCHAR(500),
    prev_fulfillment_status TEXT,
    prev_sales_stage        TEXT,
    undone_by               BIGINT       NOT NULL REFERENCES hr.employee (employee_id),
    undone_at               TIMESTAMPTZ  NOT NULL DEFAULT now()
);
CREATE INDEX idx_delivery_record_undone_request ON sales.delivery_record_undone (delivery_request_id);
CREATE INDEX idx_delivery_record_undone_ticket ON sales.delivery_record_undone (ticket_id);

CREATE TABLE sales.delivery_record_item_undone (
    delivery_item_id BIGINT PRIMARY KEY,
    delivery_id      BIGINT        NOT NULL REFERENCES sales.delivery_record_undone (delivery_id),
    item_id          BIGINT        NOT NULL REFERENCES sales.ticket_item (item_id),
    qty              NUMERIC(12,2) NOT NULL CHECK (qty > 0)
);
CREATE INDEX idx_delivery_record_item_undone_delivery ON sales.delivery_record_item_undone (delivery_id);

DO $$
DECLARE def TEXT;
BEGIN
    SELECT pg_get_constraintdef(oid) INTO def FROM pg_constraint
     WHERE conrelid = 'sales.delivery_request_event'::regclass AND conname = 'chk_delivery_request_event_kind';
    ALTER TABLE sales.delivery_request_event DROP CONSTRAINT chk_delivery_request_event_kind;
    EXECUTE 'ALTER TABLE sales.delivery_request_event ADD CONSTRAINT chk_delivery_request_event_kind '
         || replace(def, '''PROOF_REMOVED''::text', '''PROOF_REMOVED''::text, ''DELIVERY_UNDONE''::text');
END $$;
