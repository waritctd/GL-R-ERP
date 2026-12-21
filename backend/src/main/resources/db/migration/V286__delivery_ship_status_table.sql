-- V286: the delivery status list becomes data (request #141). The warehouse manager adds her own statuses; each one counts as
-- either the queue (QUEUE) or delivered (DELIVERED). The eight statuses the code already knew are seeded, locked (is_system).
-- ship_status on the round and on its history keeps the same text codes, so every existing row stays valid; the two CHECK lists
-- become references to this table.
--
-- Rollback: ALTER TABLE sales.delivery_request DROP CONSTRAINT fk_delivery_request_ship_status; ALTER TABLE
-- sales.delivery_request_event DROP CONSTRAINT fk_delivery_request_event_status; set rows holding an own code to 'OTHER'
-- (delivery_request only; the event history is insert only, so null those codes with the trigger disabled); re-declare the two
-- CHECK lists as V277 did; DROP TABLE sales.delivery_ship_status.

CREATE TABLE sales.delivery_ship_status (
    code        TEXT PRIMARY KEY CONSTRAINT chk_delivery_ship_status_code CHECK (code ~ '^[A-Z0-9_]{1,40}$'),
    label_th    TEXT NOT NULL CONSTRAINT chk_delivery_ship_status_label CHECK (char_length(btrim(label_th)) BETWEEN 1 AND 40),
    grp         TEXT NOT NULL CONSTRAINT chk_delivery_ship_status_grp CHECK (grp IN ('QUEUE','DELIVERED')),
    is_system   BOOLEAN NOT NULL DEFAULT FALSE,
    is_active   BOOLEAN NOT NULL DEFAULT TRUE,
    sort_order  INT NOT NULL DEFAULT 1000,
    created_by  BIGINT REFERENCES hr.employee(employee_id),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX uq_delivery_ship_status_label ON sales.delivery_ship_status (lower(btrim(label_th)));
CREATE SEQUENCE sales.delivery_ship_status_own_seq;

INSERT INTO sales.delivery_ship_status (code, label_th, grp, is_system, sort_order) VALUES
    ('BY_ROUND',         'ตามรอบรถ',                              'QUEUE',     TRUE, 10),
    ('PICKUP_WAREHOUSE', 'รับเองที่โกดัง',                         'QUEUE',     TRUE, 20),
    ('PICKUP_SHOWROOM',  'รับเองที่โชว์รูม',                        'QUEUE',     TRUE, 30),
    ('DELIVERED',        'ส่งมอบสินค้าเรียบร้อย',                   'DELIVERED', TRUE, 40),
    ('DAMAGED',          'สินค้าชำรุด (รอส่งเปลี่ยน ทดแทน)',        'QUEUE',     TRUE, 50),
    ('DOC_CORRECTED',    'แก้ไขเอกสาร',                            'QUEUE',     TRUE, 60),
    ('CANCELLED',        'ยกเลิก',                                 'QUEUE',     TRUE, 70),
    ('OTHER',            'อื่น ๆ',                                 'QUEUE',     TRUE, 80);

ALTER TABLE sales.delivery_request DROP CONSTRAINT chk_delivery_request_ship_status;
ALTER TABLE sales.delivery_request ADD CONSTRAINT fk_delivery_request_ship_status
    FOREIGN KEY (ship_status) REFERENCES sales.delivery_ship_status (code);

ALTER TABLE sales.delivery_request_event DROP CONSTRAINT chk_delivery_request_event_status;
ALTER TABLE sales.delivery_request_event ADD CONSTRAINT fk_delivery_request_event_status
    FOREIGN KEY (ship_status) REFERENCES sales.delivery_ship_status (code);

CREATE INDEX idx_delivery_request_ship_status ON sales.delivery_request (ship_status) WHERE ship_status IS NOT NULL;
