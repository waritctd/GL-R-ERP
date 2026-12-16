-- Fills glr_speed with made up data. Run by db.mjs, which loads speed_target (table, rows wanted) first and runs this
-- file and fill-rest.sql in one transaction, on a database that holds only the migrations and the demo seed.
-- This half makes staff, customers, งาน and quotations.
--
-- Every value comes from a row number, and every date counts back from today, so two runs on one day give the
-- same rows. No name, number or amount here belongs to a real person or company.
--
-- A new required column on a filled table stops this script with the column's name. Add the column below.

SET LOCAL TimeZone = 'Asia/Bangkok';
SET LOCAL client_min_messages = warning;
SET LOCAL synchronous_commit = off;

-- ---------------------------------------------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------------------------------------------

-- How many more rows a table needs to reach its target. A table this database does not have needs none.
CREATE FUNCTION pg_temp.missing(wanted text) RETURNS integer LANGUAGE plpgsql VOLATILE AS $$
DECLARE have bigint;
BEGIN
    IF to_regclass(wanted) IS NULL THEN RETURN 0; END IF;
    EXECUTE format('SELECT count(*) FROM %s', wanted) INTO have;
    RETURN greatest(coalesce((SELECT n FROM speed_target WHERE tbl = wanted), 0) - have, 0);
END $$;

-- The same, for a rule that is about to fill the table. Calling it says "this table has a rule".
CREATE FUNCTION pg_temp.need(wanted text) RETURNS integer LANGUAGE plpgsql VOLATILE AS $$
BEGIN
    INSERT INTO speed_rule VALUES (wanted) ON CONFLICT DO NOTHING;
    RETURN pg_temp.missing(wanted);
END $$;

-- A steady "random" number from 0 to size - 1. The same i and salt always give the same answer.
CREATE FUNCTION pg_temp.pick(i bigint, salt integer, size integer) RETURNS integer LANGUAGE sql IMMUTABLE AS
$$ SELECT ((hashint8extended(i, salt) & 2147483647) % size)::integer $$;

-- Which parent (1 to parents) child number j belongs to. One child in five goes to the first 4% of the parents,
-- so a few parents are much heavier than the rest, as in real work.
CREATE FUNCTION pg_temp.parent(j bigint, parents bigint) RETURNS bigint LANGUAGE sql IMMUTABLE AS
$$ SELECT CASE WHEN j % 5 = 0 THEN (j / 5) % greatest(parents / 25, 1) + 1 ELSE (j - j / 5 - 1) % greatest(parents, 1) + 1 END $$;

-- 10:00 on the day that is `days` ago, plus a few hours by row. Never in the future.
CREATE FUNCTION pg_temp.ago(days integer, i bigint) RETURNS timestamptz LANGUAGE sql STABLE AS
$$ SELECT least((current_date - greatest(days, 0))::timestamptz + make_interval(hours => 8, mins => pg_temp.pick(i, 99, 540)),
                current_date::timestamptz + make_interval(secs => pg_temp.pick(i, 98, 60))) $$;

-- The backend wrote a few log lines while it ran the migrations. Their number varies, so start from none.
DELETE FROM hr.app_event;

CREATE TEMP TABLE who AS
SELECT (SELECT employee_id FROM hr.employee WHERE employee_code = 'DEMO-SLS01') AS sales,
       (SELECT employee_id FROM hr.employee WHERE employee_code = 'DEMO-MGR01') AS manager,
       (SELECT employee_id FROM hr.employee WHERE employee_code = 'DEMO-IMP01') AS import,
       (SELECT employee_id FROM hr.employee WHERE employee_code = 'DEMO-ACC01') AS account,
       (SELECT employee_id FROM hr.employee WHERE employee_code = 'DEMO-CEO01') AS ceo,
       (SELECT employee_id FROM hr.employee WHERE employee_code = 'DEMO-WH01')  AS warehouse;

-- ---------------------------------------------------------------------------------------------------------------
-- Staff (1 times): one in six sells, in the team of demo.salesmanager. Nobody made up here can sign in.
-- ---------------------------------------------------------------------------------------------------------------

INSERT INTO hr.employee (employee_code, badge_card_no, first_name_th, last_name_th, email, division_id, position_id,
                         reports_to_employee_id, pay_type, hire_date, is_active)
SELECT 'SPD-' || lpad(i::text, 5, '0'), 'SPD' || lpad(i::text, 5, '0'),
       'พนักงานทดสอบ', lpad(i::text, 5, '0'), 'speed.' || lpad(i::text, 5, '0') || '@demo.invalid',
       CASE WHEN i % 6 = 1 THEN sa.division_id ELSE other.ids[i % cardinality(other.ids) + 1] END,
       (SELECT position_id FROM hr.employee WHERE employee_code = 'DEMO-SLS01'),
       CASE WHEN i % 6 = 1 THEN who.manager END,
       'M', current_date - 1200 - i, true
FROM generate_series(1, pg_temp.need('hr.employee')) i
CROSS JOIN who
CROSS JOIN (SELECT division_id FROM hr.division WHERE source_code = 'SA') sa
CROSS JOIN (SELECT array_agg(division_id ORDER BY division_id) AS ids FROM hr.division WHERE source_code <> 'SA') other;

CREATE TEMP TABLE staff AS
SELECT row_number() OVER (ORDER BY employee_id) AS rn, count(*) OVER () AS total, employee_id, badge_card_no
FROM hr.employee;

CREATE TEMP TABLE rep AS
SELECT row_number() OVER (ORDER BY e.employee_id) AS rn, count(*) OVER () AS total, e.employee_id
FROM hr.employee e JOIN hr.division d ON d.division_id = e.division_id AND d.source_code = 'SA'
WHERE e.employee_code LIKE 'SPD-%';

-- ---------------------------------------------------------------------------------------------------------------
-- Customers
-- ---------------------------------------------------------------------------------------------------------------

INSERT INTO customers.accounting_code (code, name, tax_id)
SELECT 'T' || lpad(i::text, 6, '0'), 'ลูกค้าทดสอบ ' || lpad(i::text, 5, '0'), '0' || lpad((9900000000 + i)::text, 12, '0')
FROM generate_series(1, pg_temp.need('customers.accounting_code')) i;

INSERT INTO customers.customer (name, tax_id, address, phone, created_at, customer_code)
SELECT 'ลูกค้าทดสอบ ' || lpad(i::text, 5, '0'), '0' || lpad((9900000000 + i)::text, 12, '0'),
       i || ' ถนนทดสอบ แขวงทดสอบ เขตทดสอบ กรุงเทพฯ 10000', '02-000-' || lpad((i % 10000)::text, 4, '0'),
       pg_temp.ago(800 - pg_temp.pick(i, 1, 60), i), a.code
FROM generate_series(1, pg_temp.need('customers.customer')) i
LEFT JOIN customers.accounting_code a ON a.code = 'T' || lpad(i::text, 6, '0') AND i % 2 = 0;

CREATE TEMP TABLE cust AS
SELECT row_number() OVER (ORDER BY customer_id) AS rn, count(*) OVER () AS total, customer_id, name, tax_id, address
FROM customers.customer;

INSERT INTO customers.contact (customer_id, first_name, last_name, phone, email)
SELECT c.customer_id, 'ผู้ติดต่อ', lpad(i::text, 5, '0'), '080-000-' || lpad((i % 10000)::text, 4, '0'),
       'contact.' || i || '@demo.invalid'
FROM generate_series(1, pg_temp.need('customers.contact')) i
JOIN (SELECT DISTINCT total FROM cust) n ON true
JOIN cust c ON c.rn = (i - 1) % n.total + 1;

INSERT INTO customers.project (customer_id, name, created_at)
SELECT c.customer_id, 'โครงการทดสอบ ' || lpad(i::text, 5, '0'), pg_temp.ago(760 - pg_temp.pick(i, 2, 30), i)
FROM generate_series(1, pg_temp.need('customers.project')) i
JOIN (SELECT DISTINCT total FROM cust) n ON true
JOIN cust c ON c.rn = (i - 1) % n.total + 1;

CREATE TEMP TABLE proj AS
SELECT row_number() OVER (ORDER BY p.project_id) AS rn, count(*) OVER () AS total, p.project_id, p.customer_id,
       p.name AS project_name, c.name AS customer_name, c.tax_id, c.address,
       (SELECT min(contact_id) FROM customers.contact ct WHERE ct.customer_id = p.customer_id) AS contact_id
FROM customers.project p JOIN customers.customer c ON c.customer_id = p.customer_id;

-- ---------------------------------------------------------------------------------------------------------------
-- งาน. demo.sales holds 10 times what the busiest real rep holds. The rest goes round the made up reps.
-- Spread over the last two years, newest last. The stage follows the age: old งาน are mostly finished.
-- ---------------------------------------------------------------------------------------------------------------

CREATE TEMP TABLE stage AS
SELECT * FROM (VALUES
    (1,  'LEAD_APPROACH',       'draft',            NULL,                     NULL),
    (2,  'PRESENTATION',        'draft',            NULL,                     NULL),
    (3,  'SPEC_APPROVED',       'submitted',        NULL,                     NULL),
    (4,  'QUOTE_DESIGN_SIDE',   'quotation_issued', NULL,                     NULL),
    (5,  'QUOTE_OWNER',         'quotation_issued', NULL,                     NULL),
    (6,  'OWNER_SIGNOFF',       'quotation_issued', NULL,                     NULL),
    (7,  'AWAITING_BUYER',      'quotation_issued', NULL,                     NULL),
    (8,  'QUOTE_BUYER',         'quotation_issued', NULL,                     NULL),
    (9,  'NEGOTIATION',         'quotation_issued', NULL,                     NULL),
    (10, 'ORDER_RECEIVED',      'quotation_issued', 'DEPOSIT_NOTICE_ISSUED',  NULL),
    (11, 'DEPOSIT_RECEIVED',    'quotation_issued', 'DEPOSIT_PAID',           NULL),
    (12, 'PROCUREMENT',         'quotation_issued', 'DEPOSIT_PAID',           'IR_ISSUED'),
    (13, 'DELIVERY_SCHEDULING', 'quotation_issued', 'DEPOSIT_PAID',           'GOODS_RECEIVED'),
    (14, 'DELIVERED',           'quotation_issued', 'AWAITING_FINAL_PAYMENT', 'FULLY_DELIVERED'),
    (15, 'CLOSED_PAID',         'closed',           'FULLY_PAID',             'FULLY_DELIVERED')
) v(step, sales_stage, status, payment_status, fulfillment_status);

CREATE TEMP TABLE new_ticket AS
WITH size AS (
    SELECT pg_temp.need('sales.ticket') AS n,
           greatest(coalesce((SELECT t.n * 10 FROM speed_target t WHERE tbl = 'busiest_rep_tickets'), 0)
                    - (SELECT count(*) FROM sales.ticket t, who WHERE t.created_by = who.sales), 0) AS busy
), row_no AS (
    SELECT i, n, (730 - (i * 730) / n)::integer AS days,
           floor(i::numeric * least(busy, n) / n) > floor((i - 1)::numeric * least(busy, n) / n) AS is_sales
    FROM size, generate_series(1, size.n) i
)
SELECT i, days, is_sales,
       CASE WHEN pg_temp.pick(i, 3, 730) < days
            -- The older a งาน is, the more likely it has run its course: half won, half lost.
            THEN CASE WHEN pg_temp.pick(i, 4, 100) < 55 THEN 15 ELSE 1 + pg_temp.pick(i, 5, 9) END
            ELSE 1 + pg_temp.pick(i, 5, 14) END AS step,
       pg_temp.pick(i, 3, 730) < days AS is_done
FROM row_no;

INSERT INTO sales.ticket (code, type, title, status, priority, created_by, customer_name, customer_id, project_id, contact_id,
                          payment_status, fulfillment_status, sales_stage, lifecycle, lost_reason, lost_at,
                          created_at, updated_at, stage_updated_at, closed_at, entry_channel, last_follow_up_at,
                          next_follow_up_at, estimated_value, expected_quarter)
SELECT 'SPD-' || lpad(t.i::text, 7, '0'), 'PRICE_REQUEST', p.project_name || ' งาน ' || t.i,
       s.status, 'NORMAL',
       CASE WHEN t.is_sales OR r.employee_id IS NULL THEN who.sales ELSE r.employee_id END,
       p.customer_name, p.customer_id, p.project_id, p.contact_id,
       s.payment_status, s.fulfillment_status, s.sales_stage,
       CASE WHEN t.step = 15 THEN 'COMPLETED' WHEN NOT t.is_done THEN 'ACTIVE'
            WHEN pg_temp.pick(t.i, 6, 10) = 0 THEN 'DORMANT' WHEN pg_temp.pick(t.i, 6, 10) = 1 THEN 'ON_HOLD'
            ELSE 'CLOSED_LOST' END,
       CASE WHEN t.is_done AND t.step < 15 AND pg_temp.pick(t.i, 6, 10) > 1
            THEN (ARRAY['PRICE', 'PRODUCT_FIT', 'LEAD_TIME', 'PROJECT_CANCELLED'])[1 + pg_temp.pick(t.i, 7, 4)] END,
       CASE WHEN t.is_done AND t.step < 15 AND pg_temp.pick(t.i, 6, 10) > 1 THEN pg_temp.ago(t.days * 2 / 3, t.i) END,
       pg_temp.ago(t.days, t.i), pg_temp.ago(t.days / 2, t.i), pg_temp.ago(t.days / 2, t.i),
       CASE WHEN t.step = 15 THEN pg_temp.ago(t.days / 2, t.i) END,
       (ARRAY['DESIGNER_LED', 'OWNER_DIRECT', 'BUYER_DIRECT'])[1 + pg_temp.pick(t.i, 8, 3)],
       current_date - t.days / 2, CASE WHEN NOT t.is_done THEN current_date - 7 + pg_temp.pick(t.i, 9, 28) END,
       50000 + pg_temp.pick(t.i, 10, 2000) * 1000,
       to_char(current_date + 90 - t.days / 2, 'YYYY-"Q"Q')
FROM new_ticket t
JOIN stage s ON s.step = t.step
CROSS JOIN who
JOIN (SELECT DISTINCT total FROM proj) n ON true
JOIN proj p ON p.rn = (t.i - 1) % n.total + 1
LEFT JOIN rep r ON r.rn = (t.i - 1) % r.total + 1
ORDER BY t.i;

-- Every งาน, numbered so that the heavy few (see parent()) come first. `quoted` and `ordered` number only those far
-- enough along to have quotations, or an order with money and goods.
CREATE TEMP TABLE job AS
SELECT t.ticket_id, t.code, t.created_by AS owner_id, e.first_name_th || ' ' || e.last_name_th AS owner_name, t.customer_id,
       t.contact_id, t.customer_name, p.tax_id, p.address, p.project_name, t.lifecycle, t.sales_stage, s.step, n.days,
       row_number() OVER (ORDER BY pg_temp.pick(t.ticket_id, 20, 25), t.ticket_id) AS rn
FROM new_ticket n
JOIN sales.ticket t ON t.code = 'SPD-' || lpad(n.i::text, 7, '0')
JOIN stage s ON s.sales_stage = t.sales_stage
JOIN hr.employee e ON e.employee_id = t.created_by
JOIN proj p ON p.project_id = t.project_id;
CREATE UNIQUE INDEX ON job (rn);
CREATE UNIQUE INDEX ON job (ticket_id);

CREATE TEMP TABLE quoted AS SELECT row_number() OVER (ORDER BY rn) AS qn, job.* FROM job WHERE step >= 4;
CREATE UNIQUE INDEX ON quoted (qn);
CREATE TEMP TABLE ordered AS SELECT row_number() OVER (ORDER BY rn) AS ordn, job.* FROM job WHERE step >= 10;
CREATE UNIQUE INDEX ON ordered (ordn);
ANALYZE job;
ANALYZE quoted;
ANALYZE ordered;

INSERT INTO sales.ticket_item (ticket_id, model, brand, texture, color, size, qty, unit, qty_sqm, approved_price,
                               sort_order, qty_delivered)
SELECT o.ticket_id, 'SPD-' || pg_temp.pick(j, 30, 900), 'แบรนด์ทดสอบ ' || (1 + pg_temp.pick(j, 31, 40)), 'ด้าน',
       (ARRAY['ขาว', 'เทา', 'เบจ', 'ดำ'])[1 + pg_temp.pick(j, 32, 4)], '60x60', q.qty, 'แผ่น', q.qty * 0.36,
       300 + pg_temp.pick(j, 34, 1200), (j / (SELECT count(*) FROM job))::smallint,
       CASE WHEN o.step >= 14 THEN q.qty ELSE 0 END
FROM generate_series(1, pg_temp.need('sales.ticket_item')) j
CROSS JOIN LATERAL (SELECT 20 + pg_temp.pick(j, 33, 500) AS qty) q
JOIN job o ON o.rn = pg_temp.parent(j, (SELECT count(*) FROM job));

INSERT INTO sales.deal_party (ticket_id, customer_id, contact_id, role, status, is_headline, added_by, created_at)
SELECT o.ticket_id, o.customer_id, o.contact_id, (ARRAY['BUYER', 'OWNER', 'DESIGNER'])[1 + (j - 1) / total],
       CASE WHEN o.step >= 10 AND j <= total THEN 'AWARDED' ELSE 'ACTIVE' END, j <= total, o.owner_id, pg_temp.ago(o.days, j)
FROM (SELECT count(*)::integer AS total FROM job) n
CROSS JOIN generate_series(1, pg_temp.need('sales.deal_party')) j
JOIN job o ON o.rn = (j - 1) % total + 1
WHERE j <= total * 3;

INSERT INTO sales.ticket_event (ticket_id, actor_id, actor_name, kind, from_status, to_status, message, created_at)
SELECT o.ticket_id, o.owner_id, o.owner_name, k.kind, CASE WHEN k.kind = 'STAGE_CHANGED' THEN before.sales_stage END,
       CASE WHEN k.kind = 'STAGE_CHANGED' THEN after.sales_stage END, 'ข้อความทดสอบ ' || j,
       pg_temp.ago(CASE WHEN k.kind = 'CREATED' THEN o.days ELSE o.days - pg_temp.pick(j, 41, 60) END, j)
FROM (SELECT count(*) AS total FROM job) n
CROSS JOIN generate_series(1, pg_temp.need('sales.ticket_event')) j
-- Every งาน gets its CREATED event first, then the rest are spread.
JOIN job o ON o.rn = CASE WHEN j <= n.total THEN j ELSE pg_temp.parent(j, n.total) END
CROSS JOIN LATERAL (SELECT CASE WHEN j <= n.total THEN 'CREATED'
                                ELSE (ARRAY['STAGE_CHANGED', 'COMMENTED', 'EDITED', 'QUOTATION_SENT'])[1 + pg_temp.pick(j, 40, 4)]
                                END AS kind) k
JOIN stage before ON before.step = 1 + pg_temp.pick(j, 42, greatest(o.step - 1, 1))
JOIN stage after ON after.step = before.step + 1;

INSERT INTO sales.quotation (ticket_id, number, issued_by, created_by, sales_rep_id, issued_at, total_amount, doc_status,
                             quotation_version, customer_name, customer_address, customer_tax_id, project_name,
                             recipient_type, recipient_label, origin, submitted_at, approved_at, approved_by,
                             approval_decided_at, approval_decided_by, sent_at, accepted_at, deposit_percent,
                             validity_days, updated_at, price_mode, document_language, contact_id)
SELECT v.ticket_id, 'SPDQ-' || lpad(v.j::text, 7, '0'), v.owner_id, v.owner_id, v.owner_id, at,
       50000 + pg_temp.pick(v.j, 50, 2000) * 1000, v.doc_status, v.version, v.customer_name, v.address, v.tax_id, v.project_name,
       'BUYER', v.customer_name, 'DEAL_DIRECT',
       CASE WHEN v.doc_status <> 'DRAFT' THEN at END,
       CASE WHEN v.doc_status NOT IN ('DRAFT', 'PENDING_APPROVAL') THEN at END,
       CASE WHEN v.doc_status NOT IN ('DRAFT', 'PENDING_APPROVAL') THEN who.manager END,
       CASE WHEN v.doc_status NOT IN ('DRAFT', 'PENDING_APPROVAL') THEN at END,
       CASE WHEN v.doc_status NOT IN ('DRAFT', 'PENDING_APPROVAL') THEN who.manager END,
       CASE WHEN v.doc_status IN ('SENT', 'ACCEPTED', 'SUPERSEDED') THEN at END,
       CASE WHEN v.doc_status = 'ACCEPTED' THEN at END, 50, 30, at, 'NET', 'TH', v.contact_id
FROM (
    SELECT x.*, CASE WHEN x.version < x.versions THEN 'SUPERSEDED' WHEN x.step >= 10 THEN 'ACCEPTED'
                     ELSE (ARRAY['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SENT', 'SENT'])[1 + pg_temp.pick(x.j, 51, 5)] END AS doc_status,
           pg_temp.ago(x.days * 3 / 4 - x.version, x.j) AS at
    FROM (SELECT j, o.*, row_number() OVER (PARTITION BY o.ticket_id ORDER BY j)::integer AS version,
                 count(*) OVER (PARTITION BY o.ticket_id) AS versions
          FROM generate_series(1, pg_temp.need('sales.quotation')) j
          JOIN quoted o ON o.qn = pg_temp.parent(j, (SELECT count(*) FROM quoted))) x
) v
CROSS JOIN who
ORDER BY v.j;

CREATE TEMP TABLE quote AS
SELECT row_number() OVER (ORDER BY quotation_id) AS rn, quotation_id, ticket_id, doc_status, number, total_amount
FROM sales.quotation WHERE number LIKE 'SPDQ-%';
CREATE UNIQUE INDEX ON quote (rn);
ANALYZE quote;

INSERT INTO sales.quotation_item (quotation_id, seq, brand, model, color, texture, size, qty, qty_sqm, unit_basis, raw_unit,
                                  unit_price, amount, final_unit_price, line_subtotal, line_type, price_mode,
                                  quantity_mode, pieces_input, stock_source)
SELECT v.quotation_id, row_number() OVER (PARTITION BY v.quotation_id ORDER BY v.j), 'แบรนด์ทดสอบ ' || (1 + pg_temp.pick(v.j, 31, 40)),
       'SPD-' || pg_temp.pick(v.j, 30, 900), 'ขาว', 'ด้าน', '60x60', v.qty, v.qty * 0.36, 'PIECE', 'แผ่น', v.price,
       v.qty * v.price, v.price, v.qty * v.price, 'TILE', 'NET', 'PIECES', v.qty, 'IN_THAILAND'
FROM (SELECT j, q.quotation_id, 20 + pg_temp.pick(j, 33, 500) AS qty, 300 + pg_temp.pick(j, 34, 1200) AS price
      FROM generate_series(1, pg_temp.need('sales.quotation_item')) j
      JOIN quote q ON q.rn = (j - 1) % (SELECT count(*) FROM quote) + 1) v;
