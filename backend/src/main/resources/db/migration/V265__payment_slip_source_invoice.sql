-- A slip made from a tax invoice confirm remembers the invoice number, so a void finds it by this column
-- and not by the editable note.
ALTER TABLE sales.payment_slip ADD COLUMN source_invoice_number TEXT;

COMMENT ON COLUMN sales.payment_slip.source_invoice_number IS
  'Tax invoice number the slip was made from (invoice confirm marked paid). NULL for a slip sent by hand.';
