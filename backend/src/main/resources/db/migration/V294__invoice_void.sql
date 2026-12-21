-- Spec 0030 (request #149): one row per voided tax invoice. The void itself clears the round's invoice columns, so the cancelled
-- list reads this copy, written in the same transaction. Rows are never edited; the round link goes NULL when an undone order drops the round.
-- Forward only. Rollback: DROP TABLE sales.invoice_void.
CREATE TABLE sales.invoice_void (
    void_id             BIGSERIAL PRIMARY KEY,
    delivery_request_id BIGINT REFERENCES sales.delivery_request (delivery_request_id) ON DELETE SET NULL,
    ticket_id           BIGINT NOT NULL REFERENCES sales.ticket (ticket_id) ON DELETE CASCADE,
    round_no            INTEGER,
    invoice_number      TEXT,
    invoice_date        DATE,
    invoice_total       NUMERIC(14,2),
    customer_name       TEXT,
    customer_tax_id     TEXT,
    customer_branch     TEXT,
    payment_state       TEXT CHECK (payment_state IN ('SLIP_PENDING', 'PAID', 'AFTER_DELIVERY', 'BILLING')),
    reason              TEXT NOT NULL,
    voided_by           BIGINT REFERENCES hr.employee (employee_id),
    voided_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE sales.invoice_void IS 'A copy of each voided tax invoice as it was just before the void';
COMMENT ON COLUMN sales.invoice_void.invoice_number IS 'NULL only on a row backfilled from an event text that could not be read';
COMMENT ON COLUMN sales.invoice_void.reason IS 'Empty only on a row backfilled from an event text that could not be read';

CREATE INDEX ix_invoice_void_at ON sales.invoice_void (voided_at DESC);
CREATE INDEX ix_invoice_void_ticket ON sales.invoice_void (ticket_id);
CREATE INDEX ix_invoice_void_round ON sales.invoice_void (delivery_request_id);

-- Voids made before this table: read back from the event each one wrote,
-- 'คำขอส่งของ ครั้งที่ N · ยกเลิกใบกำกับ X ฿T · ลบรายการรับเงิน ฿R · เหตุผล: … [· สถานะการชำระเงินย้อนกลับเป็น …] · ขั้นของงานคงไว้…'. Events before 2026-12-13 open with 'รอบส่งที่ N' instead.
INSERT INTO sales.invoice_void (delivery_request_id, ticket_id, round_no, invoice_number, invoice_total, reason, voided_by, voided_at)
SELECT r.delivery_request_id, e.ticket_id, e.round_no, e.invoice_number, e.total,
       COALESCE(regexp_replace(e.reason, ' · สถานะการชำระเงินย้อนกลับเป็น [^·]*$', ''), ''), e.actor_id, e.created_at
  FROM (SELECT x.ticket_id, x.actor_id, x.created_at,
               CAST(substring(x.message FROM '(?:ครั้งที่|รอบส่งที่) ([0-9]{1,6}) ·') AS INTEGER) AS round_no,
               substring(x.message FROM 'ยกเลิกใบกำกับ ([^฿]+) ฿') AS invoice_number,
               CAST(replace(substring(x.message FROM '฿([0-9,]+\.[0-9]{2}) · ลบรายการรับเงิน'), ',', '') AS NUMERIC(14,2)) AS total,
               substring(x.message FROM ' · เหตุผล: (.*) · ขั้นของงานคงไว้') AS reason
          FROM sales.ticket_event x
         WHERE x.kind = 'TAX_INVOICE_VOIDED') e
  LEFT JOIN sales.delivery_request r ON r.ticket_id = e.ticket_id AND r.round_no = e.round_no;
