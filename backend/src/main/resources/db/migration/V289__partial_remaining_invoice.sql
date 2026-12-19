-- Spec 0029 slice 1 (#145): a remaining notice that bills picked lines and quantities.
-- A partial notice never defines what is owed (like a round invoice), and several may stand at once, each its own chain.
ALTER TABLE sales.remaining_invoice ADD COLUMN partial BOOLEAN NOT NULL DEFAULT false;
-- A revision DRAFT of a partial notice points at the ISSUED row it replaces (its number chain; a DRAFT has no base_number yet).
ALTER TABLE sales.remaining_invoice ADD COLUMN revises_id BIGINT NULL REFERENCES sales.remaining_invoice(id);
-- The resolved quotation line (its seq) a stored partial item bills; NULL on every other kind of row.
ALTER TABLE sales.remaining_invoice_item ADD COLUMN source_seq INT NULL;

-- Still one ISSUED plain notice per deal; partial ones are not counted (rounds already were not).
DROP INDEX sales.ux_remaining_invoice_ticket_issued;
CREATE UNIQUE INDEX ux_remaining_invoice_ticket_issued ON sales.remaining_invoice(ticket_id)
    WHERE status = 'ISSUED' AND delivery_request_id IS NULL AND NOT partial;
