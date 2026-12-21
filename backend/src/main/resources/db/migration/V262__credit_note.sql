-- Spec 0010: ใบลดหนี้ for short or damaged goods. Issued notes lower what the deal owes.
-- Forward only. Rollback: ALTER TABLE sales.payment_receipt DROP COLUMN credit_note_id; DROP TABLE sales.credit_note.
CREATE TABLE sales.credit_note (
    credit_note_id   BIGSERIAL PRIMARY KEY,
    ticket_id        BIGINT NOT NULL REFERENCES sales.ticket (ticket_id) ON DELETE CASCADE,
    doc_number       TEXT NOT NULL UNIQUE,
    status           TEXT NOT NULL DEFAULT 'ISSUED' CHECK (status IN ('ISSUED', 'CANCELLED')),
    invoice_kind     TEXT NOT NULL CHECK (invoice_kind IN ('REMAINING_INVOICE', 'TAX_INVOICE', 'OTHER')),
    invoice_number   TEXT NOT NULL,
    invoice_amount   NUMERIC(14,2),
    reason_code      TEXT NOT NULL CHECK (reason_code IN ('SHORT', 'DAMAGED', 'OTHER')),
    reason_text      TEXT NOT NULL,
    lines            JSONB NOT NULL,
    net_amount       NUMERIC(14,2) NOT NULL CHECK (net_amount > 0),
    vat_amount       NUMERIC(14,2) NOT NULL CHECK (vat_amount >= 0),
    total_amount     NUMERIC(14,2) NOT NULL CHECK (total_amount > 0),
    customer_name    TEXT,
    customer_tax_id  TEXT,
    customer_address TEXT,
    created_by       BIGINT NOT NULL REFERENCES hr.employee (employee_id),
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    cancelled_by     BIGINT REFERENCES hr.employee (employee_id),
    cancelled_at     TIMESTAMPTZ,
    cancel_reason    TEXT
);

CREATE INDEX ix_credit_note_ticket ON sales.credit_note (ticket_id) WHERE status = 'ISSUED';

ALTER TABLE sales.payment_receipt ADD COLUMN credit_note_id BIGINT REFERENCES sales.credit_note (credit_note_id);
