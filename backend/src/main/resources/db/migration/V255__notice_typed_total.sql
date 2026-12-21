-- Feedback #88: a rep may type the VAT-inclusive amount a notice asks for (a round figure the customer wants to pay).
-- NULL = computed as before (deposit: percent of the quotation total; remaining invoice: items minus deposit).
ALTER TABLE sales.deposit_notice
    ADD COLUMN typed_total NUMERIC(15,2) CHECK (typed_total IS NULL OR typed_total > 0);
ALTER TABLE sales.remaining_invoice
    ADD COLUMN typed_total NUMERIC(15,2) CHECK (typed_total IS NULL OR typed_total > 0);

COMMENT ON COLUMN sales.deposit_notice.typed_total IS 'VAT-inclusive total the rep typed for this notice; NULL = computed from deposit_percent. Survives line changes, cleared by a re-point or a percent save.';
COMMENT ON COLUMN sales.remaining_invoice.typed_total IS 'VAT-inclusive grand total the rep typed for this invoice; NULL = computed from items minus the deposit. Applied by every money snapshot.';
