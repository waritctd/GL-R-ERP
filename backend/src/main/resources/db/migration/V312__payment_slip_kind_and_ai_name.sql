-- Spec 0038 (#167): a slip says whether the money is a deposit (AI) or payment for goods (IV), and on a deposit whose name and
-- address the AI is issued to. The ai_* columns are a copy taken when the slip is sent (or corrected). Nothing is backfilled:
-- NULL money_kind is an older slip. An older app build ignores the new columns.
ALTER TABLE sales.payment_slip
    ADD COLUMN money_kind               TEXT CONSTRAINT chk_payment_slip_money_kind CHECK (money_kind IN ('DEPOSIT', 'BALANCE')),
    ADD COLUMN ai_customer_id           BIGINT REFERENCES customers.customer (customer_id),
    ADD COLUMN ai_customer_source       TEXT CONSTRAINT chk_payment_slip_ai_customer_source
        CHECK (ai_customer_source IN ('DEAL', 'QUOTATION', 'DEPOSIT_NOTICE', 'PREVIOUS_ROUND', 'LIST')),
    ADD COLUMN ai_name                  TEXT,
    ADD COLUMN ai_tax_id                TEXT,
    ADD COLUMN ai_branch                TEXT,
    ADD COLUMN ai_address               TEXT,
    ADD COLUMN ai_address_attachment_id BIGINT REFERENCES sales.attachment (attachment_id) ON DELETE SET NULL;
