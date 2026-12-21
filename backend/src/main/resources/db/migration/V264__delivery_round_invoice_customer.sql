-- V264: the tax invoice customer of one delivery round (spec 0014). Sales picks the customer (with where the pick came
-- from); the four text columns are the frozen copy written when the tax invoice is confirmed and cleared by a void.
--
-- Rollback: ALTER TABLE sales.delivery_request DROP COLUMN the six columns below.

ALTER TABLE sales.delivery_request
    ADD COLUMN invoice_customer_id      BIGINT REFERENCES customers.customer(customer_id) ON DELETE RESTRICT,
    ADD COLUMN invoice_customer_source  TEXT
        CONSTRAINT chk_delivery_request_invoice_customer_source
        CHECK (invoice_customer_source IN ('DEAL', 'QUOTATION', 'DEPOSIT_NOTICE', 'PREVIOUS_ROUND', 'LIST')),
    ADD COLUMN invoice_customer_name    TEXT,
    ADD COLUMN invoice_customer_tax_id  TEXT,
    ADD COLUMN invoice_customer_branch  TEXT,
    ADD COLUMN invoice_customer_address TEXT;
