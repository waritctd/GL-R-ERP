-- V274: import treasury slice T2 (spec 0016, request #122 item 3): credit days per factory, the supplier invoices import
-- types in (one row each, paid and cancelled kept with who and when), and the dedupe table of the 07:30 reminder job.
-- Rollback: DROP TABLE sales.treasury_reminder_sent;
--           DROP TABLE sales.supplier_invoice;
--           ALTER TABLE price_catalog.factories DROP COLUMN credit_days;
--           DELETE FROM hr.flyway_schema_history WHERE version = '274';  (so Flyway applies it again, not 'missing')

ALTER TABLE price_catalog.factories
    ADD COLUMN credit_days INT CHECK (credit_days BETWEEN 0 AND 365);

CREATE TABLE sales.supplier_invoice (
    supplier_invoice_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    factory_id          BIGINT NOT NULL REFERENCES price_catalog.factories(factory_id),
    invoice_no          VARCHAR(60) NOT NULL,
    invoice_date        DATE NOT NULL,
    amount              NUMERIC(16,2) NOT NULL CHECK (amount > 0),
    currency            CHAR(3) NOT NULL,
    credit_days         INT,
    due_date            DATE NOT NULL,
    shipment_round_id   BIGINT REFERENCES sales.shipment_round(shipment_round_id),
    attachment_id       BIGINT REFERENCES hr.file_attachment(attachment_id),
    note                VARCHAR(255),
    paid_on             DATE,
    paid_by             BIGINT REFERENCES hr.employee(employee_id),
    paid_marked_at      TIMESTAMPTZ,
    cancelled_at        TIMESTAMPTZ,
    cancelled_by        BIGINT REFERENCES hr.employee(employee_id),
    cancel_reason       VARCHAR(255),
    created_by          BIGINT NOT NULL REFERENCES hr.employee(employee_id),
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_by          BIGINT NOT NULL REFERENCES hr.employee(employee_id),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_supplier_invoice_due CHECK (due_date >= invoice_date),
    CONSTRAINT ck_supplier_invoice_paid CHECK ((paid_on IS NULL) = (paid_by IS NULL) AND (paid_on IS NULL) = (paid_marked_at IS NULL)),
    CONSTRAINT ck_supplier_invoice_cancelled CHECK ((cancelled_at IS NULL) = (cancelled_by IS NULL) AND (cancelled_at IS NULL) = (cancel_reason IS NULL))
);

CREATE UNIQUE INDEX uq_supplier_invoice_no ON sales.supplier_invoice(factory_id, lower(invoice_no)) WHERE cancelled_at IS NULL;
CREATE INDEX ix_supplier_invoice_due ON sales.supplier_invoice(due_date) WHERE paid_on IS NULL AND cancelled_at IS NULL;

CREATE TABLE sales.treasury_reminder_sent (
    item_kind TEXT NOT NULL,
    item_key  TEXT NOT NULL,
    due_date  DATE NOT NULL,
    sent_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (item_kind, item_key, due_date)
);
