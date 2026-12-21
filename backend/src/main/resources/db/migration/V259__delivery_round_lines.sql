-- V259: choose lines and quantities per delivery round, and a remaining invoice per round (spec 0007, feedback #94 #96).
-- Forward only. Rollback: running the previous image needs no schema change while no round invoice exists. Once one
-- does, do not downgrade until finance has reconciled those deals: the old code reads any ISSUED invoice, even a single
-- one, as billing the whole remainder, so a partial one would shrink what the customer owes. Superseding alone does not
-- restore it: each such ticket needs its invoices SUPERSEDED (note their numbers: they were handed to the customer) and,
-- where a balance is still billed, one invoice for the whole remainder; a billing note built on a superseded one also
-- needs reissuing, or it never settles. Then: drop ux_remaining_invoice_round_issued and
-- ux_remaining_invoice_ticket_issued, recreate the latter as UNIQUE (ticket_id) WHERE status = 'ISSUED', and only then
-- drop the three columns. Prefer fixing forward.

-- The quotation line an order line came from, so a round has a money value. No FK: quotation lines get rewritten.
ALTER TABLE sales.ticket_item ADD COLUMN source_quotation_item_id BIGINT;
-- Draft picks of an old deal whose order the first send confirms: {"<quotation_item_id>": qty}.
ALTER TABLE sales.delivery_request ADD COLUMN draft_picks JSONB;
-- Set = this remaining invoice bills that round only, and never changes what the customer owes.
ALTER TABLE sales.remaining_invoice ADD COLUMN delivery_request_id BIGINT REFERENCES sales.delivery_request(delivery_request_id);

DROP INDEX sales.ux_remaining_invoice_ticket_issued;
CREATE UNIQUE INDEX ux_remaining_invoice_ticket_issued ON sales.remaining_invoice(ticket_id)
    WHERE status = 'ISSUED' AND delivery_request_id IS NULL;
CREATE UNIQUE INDEX ux_remaining_invoice_round_issued ON sales.remaining_invoice(delivery_request_id)
    WHERE status = 'ISSUED' AND delivery_request_id IS NOT NULL;

-- Backfill: only an order whose rows match its confirmed quotation's goods lines one to one (position and quantity).
WITH confirmed AS (
    SELECT DISTINCT ON (ticket_id) ticket_id, related_document_id AS quotation_id
      FROM sales.ticket_event
     WHERE kind = 'DEAL_PROMOTED_FROM_QUOTATION' AND related_document_type = 'QUOTATION'
     ORDER BY ticket_id, created_at DESC, event_id DESC
), q AS (
    SELECT c.ticket_id, qi.quotation_item_id, qi.qty,
           row_number() OVER (PARTITION BY c.ticket_id ORDER BY qi.seq) AS pos,
           count(*) OVER (PARTITION BY c.ticket_id) AS n
      FROM confirmed c JOIN sales.quotation_item qi ON qi.quotation_id = c.quotation_id
     WHERE qi.line_type IS DISTINCT FROM 'ADJUSTMENT' AND qi.qty > 0
), t AS (
    SELECT ti.ticket_id, ti.item_id, ti.qty,
           row_number() OVER (PARTITION BY ti.ticket_id ORDER BY ti.sort_order, ti.item_id) AS pos,
           count(*) OVER (PARTITION BY ti.ticket_id) AS n
      FROM sales.ticket_item ti WHERE ti.ticket_id IN (SELECT ticket_id FROM confirmed)
), pairs AS (
    SELECT t.ticket_id, t.item_id, q.quotation_item_id,
           bool_and(t.qty = q.qty AND t.n = q.n) OVER (PARTITION BY t.ticket_id) AS ok
      FROM t JOIN q ON q.ticket_id = t.ticket_id AND q.pos = t.pos
)
UPDATE sales.ticket_item ti SET source_quotation_item_id = p.quotation_item_id
  FROM pairs p WHERE p.item_id = ti.item_id AND p.ok;
