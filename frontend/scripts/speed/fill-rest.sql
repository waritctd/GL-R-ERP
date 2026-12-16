-- The second half of the fill: everything that hangs on a งาน, then logs and attendance. Runs after fill.sql in the
-- same transaction and uses its helpers and its job, quoted and ordered lists.

INSERT INTO sales.quotation_approver_snapshot (quotation_id, approver_id, approver_name_th)
SELECT q.quotation_id, who.manager, 'ผู้อนุมัติทดสอบ'
FROM quote q CROSS JOIN who
WHERE q.doc_status NOT IN ('DRAFT', 'PENDING_APPROVAL')
ORDER BY q.rn LIMIT pg_temp.need('sales.quotation_approver_snapshot');

INSERT INTO sales.deal_activity (ticket_id, activity_date, kind, note, created_by_id, created_at)
SELECT o.ticket_id, (pg_temp.ago(d.days, j))::date,
       (ARRAY['CALL', 'MEETING', 'SITE_VISIT', 'MESSAGE', 'QUOTATION_FOLLOWUP'])[1 + pg_temp.pick(j, 60, 5)],
       'บันทึกทดสอบ ' || j, o.owner_id, pg_temp.ago(d.days, j)
FROM generate_series(1, pg_temp.need('sales.deal_activity')) j
JOIN job o ON o.rn = pg_temp.parent(j, (SELECT count(*) FROM job))
CROSS JOIN LATERAL (SELECT pg_temp.pick(j, 61, greatest(o.days, 1)) AS days) d;

INSERT INTO sales.visit (owner_id, ticket_id, contact_name, planned_date, planned_time, status, done_at)
SELECT o.owner_id, o.ticket_id, 'ผู้ติดต่อ ' || lpad(j::text, 5, '0'), current_date + d.day,
       time '09:00' + make_interval(mins => 30 * pg_temp.pick(j, 63, 14)),
       CASE WHEN d.day < 0 THEN 'DONE' ELSE 'PLANNED' END, CASE WHEN d.day < 0 THEN pg_temp.ago(-d.day, j) END
FROM generate_series(1, pg_temp.need('sales.visit')) j
JOIN job o ON o.rn = pg_temp.parent(j, (SELECT count(*) FROM job))
CROSS JOIN LATERAL (SELECT pg_temp.pick(j, 62, 194) - 180 AS day) d;

INSERT INTO sales.expected_payment (ticket_id, kind, amount, expected_week, status, created_by, created_at)
SELECT o.ticket_id, (ARRAY['DEPOSIT', 'ON_DELIVERY', 'BALANCE'])[1 + pg_temp.pick(j, 64, 3)],
       10000 + pg_temp.pick(j, 65, 500) * 1000, date_trunc('week', current_date)::date + 7 * (pg_temp.pick(j, 66, 16) - 8),
       CASE WHEN o.step >= 10 THEN 'CANCELLED' ELSE 'OPEN' END, o.owner_id, pg_temp.ago(o.days / 2, j)
FROM generate_series(1, pg_temp.need('sales.expected_payment')) j
JOIN quoted o ON o.qn = pg_temp.parent(j, (SELECT count(*) FROM quoted));

-- ---------------------------------------------------------------------------------------------------------------
-- คำขอราคา, with what the factories answered, the costing and the price decision
-- ---------------------------------------------------------------------------------------------------------------

INSERT INTO sales.pricing_request (request_code, ticket_id, recipient_type, recipient_label, status, requested_by,
                                   assigned_import_id, required_date, submitted_at, picked_up_at, cancelled_at,
                                   created_at, updated_at)
SELECT 'SPDP-' || lpad(v.j::text, 7, '0'), v.ticket_id, 'BUYER', v.customer_name, v.status, v.owner_id,
       CASE WHEN v.status NOT IN ('DRAFT', 'SUBMITTED') THEN who.import END, current_date - v.days / 2 + 14,
       CASE WHEN v.status <> 'DRAFT' THEN v.at END, CASE WHEN v.status NOT IN ('DRAFT', 'SUBMITTED') THEN v.at END,
       CASE WHEN v.status = 'CANCELLED' THEN v.at END, v.at, v.at
FROM (SELECT j, o.*, pg_temp.ago(o.days * 4 / 5, j) AS at,
             CASE WHEN o.step >= 10 THEN 'QUOTATION_ACCEPTED' WHEN o.lifecycle = 'CLOSED_LOST' THEN 'CANCELLED'
                  ELSE (ARRAY['DRAFT', 'SUBMITTED', 'IMPORT_REVIEWING', 'AWAITING_FACTORY_RESPONSE', 'READY_FOR_CEO_REVIEW',
                              'APPROVED_FOR_QUOTATION', 'QUOTATION_ISSUED'])[1 + pg_temp.pick(j, 70, 7)] END AS status
      FROM generate_series(1, pg_temp.need('sales.pricing_request')) j
      JOIN quoted o ON o.qn = pg_temp.parent(j, (SELECT count(*) FROM quoted))) v
CROSS JOIN who
ORDER BY v.j;

CREATE TEMP TABLE pr AS
SELECT row_number() OVER (ORDER BY pricing_request_id) AS rn, pricing_request_id, ticket_id, status, requested_by, created_at
FROM sales.pricing_request WHERE request_code LIKE 'SPDP-%';
CREATE UNIQUE INDEX ON pr (rn);
ANALYZE pr;

INSERT INTO sales.pricing_request_item (pricing_request_id, brand, model, color, texture, size, requested_qty, requested_qty_sqm,
                                        requested_unit, quantity_type, requested_unit_basis, sort_order,
                                        resolved_factory_name, created_at)
SELECT p.pricing_request_id, 'แบรนด์ทดสอบ ' || (1 + pg_temp.pick(j, 31, 40)), 'SPD-' || pg_temp.pick(j, 30, 900), 'เทา', 'ด้าน',
       '60x60', q.qty, q.qty * 0.36, 'แผ่น', 'ESTIMATE', 'PER_PIECE', (j / n.total)::integer, 'โรงงานทดสอบ 1', p.created_at
FROM (SELECT count(*) AS total FROM pr) n
CROSS JOIN generate_series(1, pg_temp.need('sales.pricing_request_item')) j
CROSS JOIN LATERAL (SELECT 20 + pg_temp.pick(j, 33, 500) AS qty) q
JOIN pr p ON p.rn = pg_temp.parent(j, n.total);

INSERT INTO sales.pricing_request_event (pricing_request_id, ticket_id, actor_id, actor_name, event_kind, to_status, message,
                                         created_at)
SELECT p.pricing_request_id, p.ticket_id, p.requested_by, 'พนักงานทดสอบ', 'STATUS_CHANGED', p.status, 'ข้อความทดสอบ ' || j,
       p.created_at
FROM generate_series(1, pg_temp.need('sales.pricing_request_event')) j
JOIN pr p ON p.rn = pg_temp.parent(j, (SELECT count(*) FROM pr));

INSERT INTO sales.factory_quote (quote_code, pricing_request_id, factory_name_snapshot, status, default_currency, requested_at,
                                 received_at, created_by, created_at)
SELECT 'SPDF-' || lpad(v.j::text, 7, '0'), v.pricing_request_id,
       'โรงงานทดสอบ ' || row_number() OVER (PARTITION BY v.rn ORDER BY v.j), 'READY_FOR_COSTING', 'EUR', v.created_at,
       v.created_at, who.import, v.created_at
FROM (SELECT j, p.* FROM generate_series(1, pg_temp.need('sales.factory_quote')) j
      JOIN pr p ON p.rn = pg_temp.parent(j, (SELECT count(*) FROM pr))) v
CROSS JOIN who
ORDER BY v.j;

-- Rows that must match two parents take the pairs in a fixed order: the first line of every parent, then the second.
-- When there are fewer pairs than rows wanted, the table stays a little smaller.
INSERT INTO sales.factory_quote_item (factory_quote_id, pricing_request_item_id, quoted_quantity, quoted_unit, unit_basis,
                                      raw_unit_price, currency, sort_order)
SELECT v.factory_quote_id, v.pricing_request_item_id, v.requested_qty, 'แผ่น', 'PER_PIECE',
       5 + pg_temp.pick(v.pricing_request_item_id, 71, 60), 'EUR', v.line
FROM (SELECT f.factory_quote_id, i.pricing_request_item_id, i.requested_qty,
             row_number() OVER (PARTITION BY f.factory_quote_id ORDER BY i.pricing_request_item_id) AS line
      FROM sales.factory_quote f JOIN sales.pricing_request_item i USING (pricing_request_id)) v
ORDER BY v.line, v.factory_quote_id LIMIT pg_temp.need('sales.factory_quote_item');

-- Only a request with factory prices can be costed. The half with the most lines is, some more than once.
CREATE TEMP TABLE priced AS
SELECT row_number() OVER (ORDER BY count(DISTINCT i.pricing_request_item_id) DESC, p.rn) AS rn, (count(*) OVER () + 1) / 2 AS total,
       p.pricing_request_id, p.created_at
FROM pr p JOIN sales.factory_quote f USING (pricing_request_id) JOIN sales.factory_quote_item i USING (factory_quote_id)
GROUP BY p.rn, p.pricing_request_id, p.created_at;

INSERT INTO sales.pricing_costing (costing_code, pricing_request_id, version_no, status, created_by, created_at, calculated_at,
                                   submitted_by, submitted_at, total_landed_cost_thb)
SELECT 'SPDC-' || lpad(v.j::text, 7, '0'), v.pricing_request_id, row_number() OVER (PARTITION BY v.rn ORDER BY v.j), 'SUBMITTED',
       who.import, v.created_at, v.created_at, who.import, v.created_at, 20000 + pg_temp.pick(v.j, 72, 900) * 1000
FROM (SELECT j, p.* FROM generate_series(1, pg_temp.need('sales.pricing_costing')) j
      JOIN priced p ON p.rn = (j - 1) % p.total + 1) v
CROSS JOIN who
ORDER BY v.j;

INSERT INTO sales.pricing_costing_item (pricing_costing_id, pricing_request_item_id, factory_quote_id, factory_quote_item_id,
                                        factory_quote_revision_no, factory_name, raw_unit_price, raw_currency, raw_unit,
                                        unit_basis, requested_quantity, requested_unit, fx_rate, fx_source, fx_effective_date,
                                        calculation_config_id, calculation_config_version, goods_cost_thb, freight_cost_thb,
                                        insurance_cost_thb, import_duty_thb, inland_transport_cost_thb, cif_cost_thb,
                                        landed_cost_per_unit_thb, total_landed_cost_thb, clearance_fee_thb, calculated_at,
                                        requested_unit_basis, normalized_quantity_pieces)
SELECT v.pricing_costing_id, v.pricing_request_item_id, v.factory_quote_id, v.factory_quote_item_id, 1, v.factory_name_snapshot,
       v.raw_unit_price, 'EUR', 'แผ่น', 'PER_PIECE', v.quoted_quantity, 'แผ่น', 40, 'MANUAL', v.calculated_at::date, 1, 1,
       v.cost, v.cost * 0.1, v.cost * 0.01, v.cost * 0.05, v.cost * 0.02, v.cost * 1.11, v.raw_unit_price * 40 * 1.2,
       v.cost * 1.2, v.cost * 0.02, v.calculated_at, 'PER_PIECE', v.quoted_quantity
FROM (SELECT c.pricing_costing_id, c.calculated_at, i.*, f.factory_name_snapshot,
             i.raw_unit_price * 40 * i.quoted_quantity AS cost,
             row_number() OVER (PARTITION BY c.pricing_costing_id ORDER BY i.pricing_request_item_id) AS line
      FROM sales.pricing_costing c
      JOIN LATERAL (SELECT DISTINCT ON (x.pricing_request_item_id) x.*
                    FROM sales.factory_quote_item x JOIN sales.factory_quote y USING (factory_quote_id)
                    WHERE y.pricing_request_id = c.pricing_request_id
                    ORDER BY x.pricing_request_item_id, x.factory_quote_item_id) i ON true
      JOIN sales.factory_quote f ON f.factory_quote_id = i.factory_quote_id) v
ORDER BY v.line, v.pricing_costing_id LIMIT pg_temp.need('sales.pricing_costing_item');

-- The newest costing of a request holds its approved decision.
INSERT INTO sales.pricing_decision (decision_code, pricing_request_id, pricing_costing_id, decision_version_no, status,
                                    default_margin_pct, created_by, created_at, approved_by, approved_at)
SELECT 'SPDD-' || lpad(row_number() OVER (ORDER BY c.pricing_costing_id)::text, 7, '0'), c.pricing_request_id,
       c.pricing_costing_id, c.version_no,
       CASE WHEN c.version_no = max(c.version_no) OVER (PARTITION BY c.pricing_request_id) THEN 'APPROVED' ELSE 'SUPERSEDED' END,
       0.3, who.ceo, c.created_at, who.ceo, c.created_at
FROM (SELECT * FROM sales.pricing_costing ORDER BY pricing_costing_id LIMIT pg_temp.need('sales.pricing_decision')) c
CROSS JOIN who
ORDER BY c.pricing_costing_id;

INSERT INTO sales.pricing_decision_item (pricing_decision_id, pricing_request_item_id, pricing_costing_item_id,
                                         requested_unit_basis, requested_quantity, normalized_quantity_pieces, currency,
                                         approved_margin_pct, approved_selling_price_per_requested_unit, net_unit_price)
SELECT v.pricing_decision_id, v.pricing_request_item_id, v.pricing_costing_item_id, 'PER_PIECE', v.requested_quantity,
       v.requested_quantity, 'THB', 0.3, v.landed_cost_per_unit_thb * 1.3, v.landed_cost_per_unit_thb * 1.3
FROM (SELECT d.pricing_decision_id, i.*,
             row_number() OVER (PARTITION BY d.pricing_decision_id ORDER BY i.pricing_request_item_id) AS line
      FROM sales.pricing_decision d JOIN sales.pricing_costing_item i ON i.pricing_costing_id = d.pricing_costing_id) v
ORDER BY v.line, v.pricing_decision_id LIMIT pg_temp.need('sales.pricing_decision_item');

-- ---------------------------------------------------------------------------------------------------------------
-- Money
-- ---------------------------------------------------------------------------------------------------------------

INSERT INTO sales.deposit_notice (ticket_id, version, doc_number, issue_date, status, customer_name, customer_tax_id,
                                  customer_address, project_name, subtotal, deposit_amount, vat_amount, total_payable,
                                  issued_by_id, issued_by_name, addressee_customer_id, created_at, updated_at)
SELECT v.ticket_id, v.version, 'SPDN-' || lpad(v.j::text, 7, '0'), v.at::date,
       CASE WHEN v.version = v.versions THEN 'ISSUED' ELSE 'SUPERSEDED' END, v.customer_name, v.tax_id, v.address,
       v.project_name, v.amount * 2, v.amount, v.amount * 0.07, v.amount * 1.07, who.account, 'ฝ่ายบัญชีทดสอบ', v.customer_id,
       v.at, v.at
FROM (SELECT j, o.*, 20000 + pg_temp.pick(j, 80, 900) * 1000 AS amount, pg_temp.ago(o.days / 2, j) AS at,
             row_number() OVER (PARTITION BY o.ticket_id ORDER BY j) AS version,
             count(*) OVER (PARTITION BY o.ticket_id) AS versions
      FROM generate_series(1, pg_temp.need('sales.deposit_notice')) j
      JOIN ordered o ON o.ordn = pg_temp.parent(j, (SELECT count(*) FROM ordered))) v
CROSS JOIN who
ORDER BY v.j;

INSERT INTO sales.deposit_notice_item (deposit_notice_id, seq, description, qty, unit_price, net_unit_price, amount)
SELECT n.deposit_notice_id, (j - 1) / n.total + 1, 'กระเบื้องทดสอบ ' || j, 100, 500, 500, 50000
FROM generate_series(1, pg_temp.need('sales.deposit_notice_item')) j
JOIN (SELECT row_number() OVER (ORDER BY deposit_notice_id) AS rn, count(*) OVER ()::integer AS total, deposit_notice_id
      FROM sales.deposit_notice) n ON n.rn = (j - 1) % n.total + 1;

-- A งาน has at most one live final invoice. The earlier ones read as replaced.
INSERT INTO sales.remaining_invoice (ticket_id, base_number, version, doc_number, status, doc_date, customer_name,
                                     customer_tax_id, customer_address, project_name, items_total, deposit_deduction,
                                     net_amount, vat_amount, grand_total, created_by_id, issued_by_id, issued_by_name,
                                     issued_at, addressee_customer_id, created_at)
SELECT v.ticket_id, 'SPDI-' || lpad(v.j::text, 7, '0'), 1, 'SPDI-' || lpad(v.j::text, 7, '0'),
       CASE WHEN v.version = v.versions THEN 'ISSUED' ELSE 'SUPERSEDED' END, v.at::date, v.customer_name, v.tax_id, v.address,
       v.project_name, v.amount * 2, v.amount, v.amount, v.amount * 0.07, v.amount * 1.07, who.account, who.account,
       'ฝ่ายบัญชีทดสอบ', v.at, v.customer_id, v.at
FROM (SELECT j, o.*, 20000 + pg_temp.pick(j, 80, 900) * 1000 AS amount, pg_temp.ago(o.days / 3, j) AS at,
             row_number() OVER (PARTITION BY o.ticket_id ORDER BY j) AS version,
             count(*) OVER (PARTITION BY o.ticket_id) AS versions
      FROM generate_series(1, pg_temp.need('sales.remaining_invoice')) j
      JOIN ordered o ON o.ordn = pg_temp.parent(j, (SELECT count(*) FROM ordered))) v
CROSS JOIN who
ORDER BY v.j;

INSERT INTO sales.remaining_invoice_item (remaining_invoice_id, seq, description, qty, unit, unit_price, net_unit_price, amount)
SELECT v.id, (j - 1) / v.total + 1, 'กระเบื้องทดสอบ ' || j, 100, 'แผ่น', 500, 500, 50000
FROM generate_series(1, pg_temp.need('sales.remaining_invoice_item')) j
JOIN (SELECT row_number() OVER (ORDER BY id) AS rn, count(*) OVER ()::integer AS total, id FROM sales.remaining_invoice) v
  ON v.rn = (j - 1) % v.total + 1;

INSERT INTO sales.payment_receipt (ticket_id, kind, amount, received_at, recorded_by, receipt_ref, customer_name, express_doc_no,
                                   express_done_at, express_done_by, created_at)
SELECT v.ticket_id, v.kind, 10000 + pg_temp.pick(v.j, 81, 900) * 1000, v.at, who.account, 'SPDR-' || lpad(v.j::text, 7, '0'),
       v.customer_name, CASE WHEN v.done THEN 'SPDX-' || lpad(v.j::text, 7, '0') END, CASE WHEN v.done THEN v.at END,
       CASE WHEN v.done THEN who.account END, v.at
FROM (SELECT j, o.*, CASE WHEN o.step >= 14 AND j % 2 = 0 THEN 'BALANCE' ELSE 'DEPOSIT' END AS kind,
             pg_temp.ago(o.days / 3, j) AS at, pg_temp.pick(j, 82, 10) > 0 AS done
      FROM generate_series(1, pg_temp.need('sales.payment_receipt')) j
      JOIN ordered o ON o.ordn = pg_temp.parent(j, (SELECT count(*) FROM ordered))) v
CROSS JOIN who
ORDER BY v.j;

INSERT INTO sales.attachment (ticket_id, file_name, file_path, file_size, mime_type, uploaded_by, uploaded_at)
SELECT o.ticket_id, 'ไฟล์ทดสอบ-' || j || '.pdf', 'speed/none-' || j || '.pdf', 1000, 'application/pdf', o.owner_id,
       pg_temp.ago(o.days / 2, j)
FROM generate_series(1, pg_temp.need('sales.attachment')) j
JOIN job o ON o.rn = pg_temp.parent(j, (SELECT count(*) FROM job))
ORDER BY j;

INSERT INTO sales.payment_slip (ticket_id, attachment_id, amount, transfer_date, status, submitted_by, submitted_at, decided_by,
                                decided_at)
SELECT v.ticket_id, v.attachment_id, 10000 + pg_temp.pick(v.rn, 83, 900) * 1000, v.uploaded_at::date,
       CASE WHEN v.rn % 10 = 0 THEN 'PENDING' ELSE 'CONFIRMED' END, v.owner_id, v.uploaded_at,
       CASE WHEN v.rn % 10 > 0 THEN who.account END, CASE WHEN v.rn % 10 > 0 THEN v.uploaded_at END
FROM (SELECT row_number() OVER (ORDER BY a.attachment_id) AS rn, a.ticket_id, a.attachment_id, a.uploaded_at, o.owner_id
      FROM sales.attachment a JOIN ordered o USING (ticket_id)) v
CROSS JOIN who
ORDER BY v.rn LIMIT pg_temp.need('sales.payment_slip');

INSERT INTO sales.invoice_details (invoice_number, invoice_date, gross_amount, evidence_provenance, created_at)
SELECT 'SPDV-' || lpad(j::text, 7, '0'), pg_temp.ago(d.days, j)::date, 20000 + pg_temp.pick(j, 80, 900) * 1000, 'DEMO_SEED',
       pg_temp.ago(d.days, j)
FROM generate_series(1, pg_temp.need('sales.invoice_details')) j
CROSS JOIN LATERAL (SELECT pg_temp.pick(j, 84, 730) AS days) d
ORDER BY j;

INSERT INTO sales.commission_record (invoice_id, source_ticket_id, sales_rep_id, submitted_by_id, status, payroll_month,
                                     actual_received, commissionable_base, manager_approved_by, manager_approved_at,
                                     ceo_approved_by, ceo_approved_at, approved_by_id, approved_at, created_at)
SELECT i.invoice_id, o.ticket_id, o.owner_id, who.account, s.status, date_trunc('month', i.invoice_date)::date, i.gross_amount,
       i.gross_amount, CASE WHEN s.status <> 'SUBMITTED' THEN who.manager END, CASE WHEN s.status <> 'SUBMITTED' THEN i.created_at END,
       CASE WHEN s.status = 'APPROVED' THEN who.ceo END, CASE WHEN s.status = 'APPROVED' THEN i.created_at END,
       CASE WHEN s.status = 'APPROVED' THEN who.ceo END, CASE WHEN s.status = 'APPROVED' THEN i.created_at END, i.created_at
FROM generate_series(1, pg_temp.need('sales.commission_record')) j
JOIN (SELECT row_number() OVER (ORDER BY invoice_id) AS rn, count(*) OVER () AS total, x.* FROM sales.invoice_details x
      WHERE invoice_number LIKE 'SPDV-%') i ON i.rn = (j - 1) % i.total + 1
JOIN ordered o ON o.ordn = pg_temp.parent(j, (SELECT count(*) FROM ordered))
CROSS JOIN LATERAL (SELECT CASE WHEN i.invoice_date < current_date - 45 THEN 'APPROVED'
                                ELSE (ARRAY['SUBMITTED', 'MANAGER_APPROVED', 'APPROVED'])[1 + pg_temp.pick(j, 85, 3)] END AS status) s
CROSS JOIN who
ORDER BY j;

INSERT INTO sales.billing_note (customer_id, type, base_number, doc_number, status, bill_date, customer_name, customer_tax_id,
                                total_amount, created_by_id, issued_by_id, issued_at, created_at)
SELECT c.customer_id, 'GOODS', 'SPDB-' || lpad(j::text, 7, '0'), 'SPDB-' || lpad(j::text, 7, '0'),
       CASE WHEN j % 4 = 0 THEN 'ISSUED' ELSE 'SETTLED' END, pg_temp.ago(d.days, j)::date, c.name, c.tax_id, 100000,
       who.account, who.account, pg_temp.ago(d.days, j), pg_temp.ago(d.days, j)
FROM generate_series(1, pg_temp.need('sales.billing_note')) j
JOIN cust c ON c.rn = (j - 1) % c.total + 1
CROSS JOIN LATERAL (SELECT pg_temp.pick(j, 86, 730) AS days) d
CROSS JOIN who
ORDER BY j;

INSERT INTO sales.billing_note_line (billing_note_id, seq, source_type, doc_number, doc_date, amount, note_status)
SELECT v.id, (j - 1) / v.total + 1, 'MANUAL', 'SPDM-' || lpad(j::text, 7, '0'), v.bill_date, 50000, 'ISSUED'
FROM generate_series(1, pg_temp.need('sales.billing_note_line')) j
JOIN (SELECT row_number() OVER (ORDER BY id) AS rn, count(*) OVER ()::integer AS total, id, bill_date FROM sales.billing_note) v
  ON v.rn = (j - 1) % v.total + 1;

INSERT INTO sales.receipt_import (file_name, uploaded_by, uploaded_at)
SELECT 'ไฟล์ทดสอบ-' || j || '.xlsx', who.account, pg_temp.ago(7 * j, j)
FROM generate_series(1, pg_temp.need('sales.receipt_import')) j CROSS JOIN who
ORDER BY j;

INSERT INTO sales.receipt_import_row (import_id, doc_no, doc_date, customer_name, amount, reason, status, resolved_at, resolved_by)
SELECT v.import_id, 'SPDE-' || lpad(j::text, 7, '0'), v.uploaded_at::date, 'ลูกค้าทดสอบ ' || lpad(j::text, 5, '0'), 10000 + j,
       'ทดสอบ', CASE WHEN j % 10 = 0 THEN 'UNMATCHED' ELSE 'IGNORED' END, CASE WHEN j % 10 > 0 THEN v.uploaded_at END,
       CASE WHEN j % 10 > 0 THEN who.account END
FROM generate_series(1, pg_temp.need('sales.receipt_import_row')) j
JOIN (SELECT row_number() OVER (ORDER BY import_id) AS rn, count(*) OVER () AS total, import_id, uploaded_at
      FROM sales.receipt_import) v ON v.rn = (j - 1) % v.total + 1
CROSS JOIN who
ORDER BY j;

-- ---------------------------------------------------------------------------------------------------------------
-- ส่งของออก: the rounds, their lines, what was delivered, and the trips
-- ---------------------------------------------------------------------------------------------------------------

INSERT INTO sales.delivery_request (ticket_id, round_no, status, requested_by, sent_at, forwarded_by, forwarded_at,
                                    invoice_number, invoice_date, invoice_total, invoiced_by, invoiced_at, created_at,
                                    requested_date, payment_state, invoice_customer_id, invoice_customer_source,
                                    invoice_customer_name, delivery_address, ship_status)
SELECT v.ticket_id, v.round_no, v.status, v.owner_id, v.at, CASE WHEN v.status <> 'SENT' THEN who.account END,
       CASE WHEN v.status <> 'SENT' THEN v.at END, CASE WHEN v.status = 'INVOICED' THEN 'SPDO-' || lpad(v.j::text, 7, '0') END,
       CASE WHEN v.status = 'INVOICED' THEN v.at::date END,
       CASE WHEN v.status = 'INVOICED' THEN 20000 + pg_temp.pick(v.j, 80, 900) * 1000 END,
       CASE WHEN v.status = 'INVOICED' THEN who.account END, CASE WHEN v.status = 'INVOICED' THEN v.at END, v.at, v.at::date + 7,
       'PAID', v.customer_id, 'DEAL', v.customer_name, v.address, CASE WHEN v.step >= 14 THEN 'DELIVERED' END
FROM (SELECT x.*, CASE WHEN x.step >= 14 OR x.round_no < x.rounds THEN 'INVOICED'
                       ELSE (ARRAY['SENT', 'FORWARDED', 'INVOICED', 'INVOICED'])[1 + pg_temp.pick(x.j, 90, 4)] END AS status
      FROM (SELECT j, o.*,
                   pg_temp.ago(CASE WHEN o.step >= 14 THEN o.days / 3 ELSE pg_temp.pick(j, 91, 21) END, j) AS at,
                   row_number() OVER (PARTITION BY o.ticket_id ORDER BY j) AS round_no,
                   count(*) OVER (PARTITION BY o.ticket_id) AS rounds
            FROM generate_series(1, pg_temp.need('sales.delivery_request')) j
            JOIN (SELECT row_number() OVER (ORDER BY ordn) AS sn, count(*) OVER () AS total, ordered.*
                  FROM ordered WHERE step >= 13) o ON o.sn = pg_temp.parent(j, o.total)) x) v
CROSS JOIN who
ORDER BY v.j;

-- When lines are few, half go to delivered rounds, which get all of theirs. The other half go to waiting rounds, one
-- each first and the invoiced ones before the rest, because an invoiced round without lines never shows as work to do.
INSERT INTO sales.delivery_request_line (delivery_request_id, item_id, qty)
SELECT v.delivery_request_id, v.item_id, v.qty
FROM (SELECT l.*, row_number() OVER (PARTITION BY l.waits ORDER BY CASE WHEN l.waits THEN l.line END, l.status <> 'INVOICED',
                                     l.delivery_request_id, l.item_id) AS rn
      FROM (SELECT r.delivery_request_id, r.status, r.ship_status IS NULL AS waits, i.item_id, i.qty,
                   row_number() OVER (PARTITION BY r.delivery_request_id ORDER BY i.item_id) AS line
            FROM sales.delivery_request r JOIN sales.ticket_item i USING (ticket_id)) l) v
ORDER BY v.rn, v.delivery_request_id LIMIT pg_temp.need('sales.delivery_request_line');

INSERT INTO sales.delivery_record (ticket_id, source, delivered_at, delivered_by, recipient_name, delivery_request_id)
SELECT r.ticket_id, 'WAREHOUSE', r.invoiced_at, who.warehouse, 'ผู้รับทดสอบ', r.delivery_request_id
FROM sales.delivery_request r CROSS JOIN who
WHERE r.ship_status = 'DELIVERED'
-- Rounds with the most lines first, so the records have enough items.
ORDER BY (SELECT count(*) FROM sales.delivery_request_line l WHERE l.delivery_request_id = r.delivery_request_id) DESC,
         r.delivery_request_id DESC LIMIT pg_temp.need('sales.delivery_record');

INSERT INTO sales.delivery_record_item (delivery_id, item_id, qty)
SELECT v.delivery_id, v.item_id, v.qty
FROM (SELECT d.delivery_id, l.item_id, l.qty, row_number() OVER (PARTITION BY d.delivery_id ORDER BY l.item_id) AS line
      FROM sales.delivery_record d JOIN sales.delivery_request_line l USING (delivery_request_id)) v
ORDER BY v.line, v.delivery_id LIMIT pg_temp.need('sales.delivery_record_item');

INSERT INTO sales.delivery_trip (delivery_date, route, time_slot, status, created_by, vehicle_type, driver)
SELECT current_date + 7 - j, 'เส้นทางทดสอบ ' || (j % 10), 'เช้า', CASE WHEN j <= 10 THEN 'OPEN' ELSE 'DONE' END, who.warehouse,
       'รถกระบะ (บริษัท)', 'คนขับทดสอบ'
FROM generate_series(1, pg_temp.need('sales.delivery_trip')) j CROSS JOIN who
ORDER BY j;

-- Half of the rounds that wait for a truck are planned on an open trip. The delivered ones sit on finished trips.
INSERT INTO sales.delivery_trip_round (delivery_trip_id, delivery_request_id, state)
SELECT t.delivery_trip_id, v.delivery_request_id, CASE WHEN v.waits THEN 'PLANNED' ELSE 'DELIVERED' END
FROM (SELECT r.delivery_request_id, r.ship_status IS NULL AS waits,
             row_number() OVER (PARTITION BY r.ship_status IS NULL ORDER BY r.delivery_request_id) AS rn
      FROM sales.delivery_request r
      WHERE r.status = 'INVOICED' AND (r.ship_status = 'DELIVERED' OR r.delivery_request_id % 2 = 0)) v
JOIN (SELECT delivery_trip_id, status = 'OPEN' AS waits, row_number() OVER (PARTITION BY status ORDER BY delivery_trip_id) AS rn,
             count(*) OVER (PARTITION BY status) AS total FROM sales.delivery_trip) t
  ON t.waits = v.waits AND t.rn = (v.rn - 1) % t.total + 1
ORDER BY v.rn, v.waits DESC LIMIT pg_temp.need('sales.delivery_trip_round');

-- ---------------------------------------------------------------------------------------------------------------
-- นำของเข้า: factories and price lists (1 times), import requests, and the shipment rounds that carry them
-- ---------------------------------------------------------------------------------------------------------------

INSERT INTO sales.designer (code, name)
SELECT 'SPD' || lpad(i::text, 5, '0'), 'ผู้ออกแบบทดสอบ ' || i FROM generate_series(1, pg_temp.need('sales.designer')) i
ORDER BY i;

INSERT INTO price_catalog.factories (name, country, default_currency)
SELECT 'โรงงานทดสอบ ' || lpad(i::text, 4, '0'), 'IT', 'EUR' FROM generate_series(1, pg_temp.need('price_catalog.factories')) i
ORDER BY i;

CREATE TEMP TABLE factory AS
SELECT row_number() OVER (ORDER BY factory_id) AS rn, count(*) OVER () AS total, factory_id, name FROM price_catalog.factories;

INSERT INTO price_catalog.price_list_versions (factory_id, label, effective_from, status, uploaded_at)
SELECT f.factory_id, 'ราคาทดสอบ ' || i, current_date - 30 * i, CASE WHEN i <= f.total THEN 'ACTIVE' ELSE 'ARCHIVED' END,
       pg_temp.ago(30 * i, i)
FROM generate_series(1, pg_temp.need('price_catalog.price_list_versions')) i JOIN factory f ON f.rn = (i - 1) % f.total + 1
ORDER BY i;

INSERT INTO price_catalog.product_prices (factory_id, version_id, product_code, collection, product_name, color, surface,
                                          size_raw, width_mm, height_mm, price, currency, price_unit, sqm_per_piece, pcs_per_box)
SELECT v.factory_id, v.version_id, 'SPD-' || lpad(i::text, 7, '0'), 'คอลเลกชันทดสอบ ' || (i % 300), 'กระเบื้องทดสอบ ' || i, 'ขาว',
       'ด้าน', '60x60', 600, 600, 10 + pg_temp.pick(i, 87, 90), 'EUR', 'per_sqm', 0.36, 4
FROM generate_series(1, pg_temp.need('price_catalog.product_prices')) i
JOIN (SELECT row_number() OVER (ORDER BY version_id) AS rn, count(*) OVER () AS total, version_id, factory_id
      FROM price_catalog.price_list_versions) v ON v.rn = (i - 1) % v.total + 1
ORDER BY i;

-- One live import request per งาน and factory, so a งาน that comes round again takes the next factory.
INSERT INTO sales.import_request (ticket_id, brand, status, doc_number, issue_date, first_issued_date, customer_name,
                                  project_name, created_by_id, issued_by_id, issued_at, factory_id, factory_name, import_step,
                                  import_step_at, lead_time_min_days, lead_time_max_days, created_at)
SELECT v.ticket_id, v.name, 'ISSUED', 'SPDT-' || lpad(v.j::text, 7, '0'), v.at::date, v.at::date, v.customer_name, v.project_name,
       who.import, who.import, v.at, v.factory_id, v.name, v.import_step, v.at::date, 60, 90, v.at
FROM (SELECT j, o.*, f.factory_id, f.name,
             pg_temp.ago(CASE WHEN o.step >= 14 THEN o.days / 2 ELSE pg_temp.pick(j, 92, 90) END, j) AS at,
             CASE WHEN o.step >= 13 THEN 'RECEIVED'
                  ELSE (ARRAY['CONTACTED', 'ORDERED', 'PICKED_UP', 'IN_TRANSIT', 'AWAITING_CUSTOMS'])[1 + pg_temp.pick(j, 93, 5)]
                  END AS import_step
      FROM generate_series(1, pg_temp.need('sales.import_request')) j
      JOIN (SELECT row_number() OVER (ORDER BY ordn) AS sn, count(*) OVER () AS total, ordered.*
            FROM ordered WHERE step >= 12) o ON o.sn = (j - 1) % o.total + 1
      JOIN factory f ON f.rn = (o.sn + (j - 1) / o.total) % f.total + 1) v
CROSS JOIN who
ORDER BY v.j;

INSERT INTO sales.import_request_item (import_request_id, ticket_item_id, seq, code, size, qty, unit)
SELECT v.import_request_id, v.item_id, v.line, v.model, v.size, v.qty, v.unit
FROM (SELECT r.import_request_id, i.item_id, i.model, i.size, i.qty, i.unit,
             row_number() OVER (PARTITION BY r.import_request_id ORDER BY i.item_id) AS line
      FROM sales.import_request r JOIN sales.ticket_item i USING (ticket_id)) v
ORDER BY v.line, v.import_request_id LIMIT pg_temp.need('sales.import_request_item');

-- The rest are lines of their own, as on requests that were entered without products on the งาน.
INSERT INTO sales.import_request_item (import_request_id, seq, code, size, qty, unit)
SELECT r.import_request_id, 1000 + j, 'SPD-' || pg_temp.pick(j, 30, 900), '60x60', 20 + pg_temp.pick(j, 33, 500), 'แผ่น'
FROM generate_series(1, pg_temp.need('sales.import_request_item')) j
JOIN (SELECT row_number() OVER (ORDER BY import_request_id) AS rn, count(*) OVER () AS total, import_request_id
      FROM sales.import_request) r ON r.rn = (j - 1) % r.total + 1
ORDER BY j;

-- A round carries goods that stand at the same step, so each round gets one step.
INSERT INTO sales.shipment_round (factory_id, factory_name, label, source, import_step, transport_mode, contacted_on, ordered_on,
                                  received_on, eta_on, created_by_id, created_at)
SELECT f.factory_id, f.name, 'รอบทดสอบ ' || j, 'PORTAL', s.step, 'SEA', current_date - d.days, current_date - d.days + 3,
       CASE WHEN s.step = 'RECEIVED' THEN current_date - d.days / 2 END, current_date - d.days / 2 + 30, who.import,
       pg_temp.ago(d.days, j)
FROM generate_series(1, pg_temp.need('sales.shipment_round')) j
JOIN factory f ON f.rn = (j - 1) % f.total + 1
CROSS JOIN LATERAL (SELECT (ARRAY['CONTACTED', 'ORDERED', 'PICKED_UP', 'IN_TRANSIT', 'AWAITING_CUSTOMS', 'RECEIVED', 'RECEIVED',
                                  'RECEIVED', 'RECEIVED', 'RECEIVED'])[(j - 1) % 10 + 1] AS step) s
CROSS JOIN LATERAL (SELECT CASE WHEN s.step = 'RECEIVED' THEN 60 + pg_temp.pick(j, 94, 600) ELSE pg_temp.pick(j, 94, 90) END AS days) d
CROSS JOIN who
ORDER BY j;

INSERT INTO sales.shipment_lot (shipment_round_id, import_request_id, import_request_item_id, qty, received_qty)
SELECT s.shipment_round_id, v.import_request_id, v.import_request_item_id, v.qty, CASE WHEN v.import_step = 'RECEIVED' THEN v.qty END
FROM (SELECT i.import_request_item_id, i.import_request_id, i.qty, r.import_step,
             row_number() OVER (PARTITION BY r.import_step ORDER BY i.seq, i.import_request_item_id) AS rn
      FROM sales.import_request_item i JOIN sales.import_request r USING (import_request_id)) v
JOIN (SELECT shipment_round_id, import_step, row_number() OVER (PARTITION BY import_step ORDER BY shipment_round_id) AS rn,
             count(*) OVER (PARTITION BY import_step) AS total FROM sales.shipment_round) s
  ON s.import_step = v.import_step AND s.rn = (v.rn - 1) % s.total + 1
ORDER BY v.import_step = 'RECEIVED', v.rn, v.import_step LIMIT pg_temp.need('sales.shipment_lot');

-- ---------------------------------------------------------------------------------------------------------------
-- Notifications, logs, attendance
-- ---------------------------------------------------------------------------------------------------------------

INSERT INTO sales.notification (employee_id, ticket_id, type, message, is_read, created_at)
SELECT o.owner_id, o.ticket_id, 'COMMENTED', 'ข้อความทดสอบ ' || j, pg_temp.pick(j, 100, 5) > 0,
       pg_temp.ago(pg_temp.pick(j, 101, 365), j)
FROM generate_series(1, pg_temp.need('sales.notification')) j
JOIN job o ON o.rn = pg_temp.parent(j, (SELECT count(*) FROM job))
ORDER BY j;

INSERT INTO hr.notification (employee_id, type, title, message, link, is_read, created_at)
SELECT s.employee_id, 'TEST', 'หัวข้อทดสอบ ' || j, 'ข้อความทดสอบ ' || j, '/', pg_temp.pick(j, 100, 5) > 0,
       pg_temp.ago(pg_temp.pick(j, 101, 365), j)
FROM generate_series(1, pg_temp.need('hr.notification')) j JOIN staff s ON s.rn = (j - 1) % s.total + 1
ORDER BY j;

INSERT INTO hr.app_event (at, kind, level, logger, message, thread, duration_ms)
SELECT pg_temp.ago(pg_temp.pick(j, 102, 365), j), k.kind, CASE WHEN k.kind = 'JOB' THEN 'INFO' ELSE 'WARN' END, 'th.co.glr.test',
       'ข้อความทดสอบ ' || j, 'test', CASE WHEN k.kind = 'JOB' THEN pg_temp.pick(j, 103, 900) END
FROM generate_series(1, pg_temp.need('hr.app_event')) j
CROSS JOIN LATERAL (SELECT CASE WHEN j % 4 = 0 THEN 'LOG' ELSE 'JOB' END AS kind) k
ORDER BY j;

INSERT INTO hr.audit_log (actor_user_id, actor_email, action, entity, entity_id, after_json, at)
SELECT o.owner_id, 'speed@demo.invalid', (ARRAY['CREATE', 'UPDATE', 'APPROVE'])[1 + pg_temp.pick(j, 104, 3)], 'ticket', o.ticket_id,
       jsonb_build_object('note', 'ข้อความทดสอบ ' || j), pg_temp.ago(pg_temp.pick(j, 105, 365), j)
FROM generate_series(1, pg_temp.need('hr.audit_log')) j
JOIN job o ON o.rn = pg_temp.parent(j, (SELECT count(*) FROM job))
ORDER BY j;

-- Two scans a day per person, going back as many days as the rows need.
INSERT INTO hr.attendance_punch (device_id, site_code, employee_id, badge_code, punch_time, work_date, punch_state)
SELECT 1, 'SHOWROOM', s.employee_id, coalesce(s.badge_card_no, 'DEMO' || s.employee_id),
       (d.day + CASE WHEN j % 2 = 1 THEN time '08:20' ELSE time '17:40' END) + make_interval(mins => pg_temp.pick(j, 106, 20)),
       d.day, (1 - j % 2)::smallint
FROM generate_series(1, pg_temp.need('hr.attendance_punch')) j
JOIN staff s ON s.rn = ((j - 1) / 2) % s.total + 1
CROSS JOIN LATERAL (SELECT current_date - 1 - ((j - 1) / 2 / s.total)::integer AS day) d
ORDER BY j;

INSERT INTO hr.attendance_daily (employee_id, work_date, site_code, check_in, check_out, total_minutes, punch_count)
SELECT s.employee_id, d.day, 'SHOWROOM', d.day + time '08:30', d.day + time '17:30', 540, 2
FROM generate_series(1, pg_temp.need('hr.attendance_daily')) j
JOIN staff s ON s.rn = (j - 1) % s.total + 1
CROSS JOIN LATERAL (SELECT current_date - 1 - ((j - 1) / s.total)::integer AS day) d
ORDER BY j
ON CONFLICT (employee_id, work_date) DO NOTHING;

INSERT INTO hr.leave_request (employee_id, leave_type_code, start_date, end_date, total_days, quota_year, reason, status,
                              quota_remaining_before, quota_remaining_after, requested_by_id, requested_at, paid_days, created_at)
SELECT s.employee_id, 'VACATION', d.day, d.day, 1, extract(year FROM d.day)::smallint, 'ทดสอบ',
       CASE WHEN d.day > current_date THEN 'SUBMITTED' ELSE 'APPROVED' END, 6, 5, s.employee_id,
       pg_temp.ago(current_date - d.day + 14, j), 1, pg_temp.ago(current_date - d.day + 14, j)
FROM generate_series(1, pg_temp.need('hr.leave_request')) j
JOIN staff s ON s.rn = (j - 1) % s.total + 1
CROSS JOIN LATERAL (SELECT current_date + 14 - pg_temp.pick(j, 107, 740) AS day) d
ORDER BY j;

INSERT INTO hr.overtime_request (employee_id, work_date, planned_start_at, planned_end_at, planned_minutes, reason, status,
                                 payroll_month, requested_by_id, requested_at, created_at)
SELECT s.employee_id, d.day, d.day + time '18:00', d.day + time '20:00', 120, 'ทดสอบ',
       CASE WHEN d.day > current_date - 7 THEN 'SUBMITTED' ELSE 'APPROVED' END, date_trunc('month', d.day)::date, s.employee_id,
       pg_temp.ago(current_date - d.day, j), pg_temp.ago(current_date - d.day, j)
FROM generate_series(1, pg_temp.need('hr.overtime_request')) j
JOIN staff s ON s.rn = (j - 1) % s.total + 1
CROSS JOIN LATERAL (SELECT current_date - pg_temp.pick(j, 108, 730) AS day) d
ORDER BY j;

-- ---------------------------------------------------------------------------------------------------------------
-- What db.mjs prints: big tables that need rows and have no rule, and tables that ended up more than 5% short.
-- ---------------------------------------------------------------------------------------------------------------

SELECT 'no rule|' || t.tbl FROM speed_target t LEFT JOIN speed_rule r USING (tbl)
WHERE r.tbl IS NULL AND t.tbl LIKE '%.%' AND t.source_rows > 1000
  AND pg_temp.missing(t.tbl) > 0 ORDER BY t.tbl;

SELECT 'short|' || t.tbl FROM speed_target t JOIN speed_rule r USING (tbl)
WHERE pg_temp.missing(t.tbl) * 20 > t.n ORDER BY t.tbl;
