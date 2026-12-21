-- V279: the accounting customer code (รหัสลูกค้า, e.g. T607 or J165-1).
-- customers.accounting_code holds every code accounting uses, loaded once from the tax invoice register.
-- customers.customer.customer_code is the code of that portal customer: filled by the load where the match is sure,
-- otherwise empty until sales pick one from the list. Not unique: the portal still holds some companies twice.
--
-- Rollback: ALTER TABLE customers.customer DROP COLUMN customer_code; DROP TABLE customers.accounting_code;

CREATE TABLE customers.accounting_code (
    code       VARCHAR(20)  PRIMARY KEY,
    name       VARCHAR(200) NOT NULL,
    tax_id     VARCHAR(20),
    created_at TIMESTAMPTZ  NOT NULL DEFAULT now()
);
COMMENT ON TABLE customers.accounting_code IS 'every accounting customer code (รหัสลูกค้า) with the name accounting files it under';

ALTER TABLE customers.customer ADD COLUMN customer_code VARCHAR(20) REFERENCES customers.accounting_code (code);
COMMENT ON COLUMN customers.customer.customer_code IS 'accounting customer code (รหัสลูกค้า) of this customer, empty until known';
