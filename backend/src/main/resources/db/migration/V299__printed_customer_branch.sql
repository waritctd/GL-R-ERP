-- Request #153: the rep chooses the customer branch (สาขา) a document prints in brackets after the company name.
--
-- printed_branch on the three documents holds that choice:
--   NULL  = never chosen. The document prints as it did before this migration: the deposit notice joins the customer's
--           branch to the end of its address, the remaining invoice and the billing note print the customer's own branch.
--   ''    = chosen: print no branch.
--   other = the branch name to print.
-- No row is backfilled, so a document saved or issued before this prints unchanged until someone saves it again.
ALTER TABLE sales.deposit_notice    ADD COLUMN printed_branch VARCHAR(100);
ALTER TABLE sales.remaining_invoice ADD COLUMN printed_branch VARCHAR(100);
ALTER TABLE sales.billing_note      ADD COLUMN printed_branch VARCHAR(100);

-- The other branches a rep has added for a customer, offered on later documents of that customer.
-- customers.customer.branch (the customer's own branch) stays as it is.
CREATE TABLE customers.customer_branch (
    customer_branch_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    customer_id        BIGINT       NOT NULL REFERENCES customers.customer (customer_id) ON DELETE CASCADE,
    name               VARCHAR(100) NOT NULL CHECK (btrim(name) <> ''),
    created_by_id      BIGINT,
    created_by_name    VARCHAR(200),
    created_at         TIMESTAMPTZ  NOT NULL DEFAULT now(),
    CONSTRAINT uq_customer_branch_name UNIQUE (customer_id, name)
);
