-- Demo only: the paper behind the made up loan of V297.1 (12 pieces of กระเบื้อง A), three days late, so ยืมอยู่ and เกินกำหนดคืน have something to show.
WITH day AS (SELECT (now() AT TIME ZONE 'Asia/Bangkok')::date AS today),
loan AS (
    INSERT INTO sales.goods_loan (doc_number, client_key, request_hash, borrower_id, borrower_name, holder_kind, holder_name, stock_place_id,
                                  loaned_on, original_due_on, due_on, net_amount, vat_amount, total_amount, stock_event_id, issued_by)
    SELECT 'GB-' || to_char(d.today, 'YYMM') || '-0001', gen_random_uuid(), 'demo', b.employee_id, 'คุณตัวอย่าง ผู้ยืม', 'SHOP', 'ร้านตัวอย่าง ค',
           p.stock_place_id, d.today - 10, d.today - 3, d.today - 3, 0, 0, 0, e.stock_event_id, w.employee_id
      FROM day d
      JOIN sales.stock_event e ON e.request_key = 'demo:loan'
      JOIN sales.stock_place p ON p.name = 'โกดังตัวอย่าง ก'
      JOIN hr.employee b ON b.employee_code = 'DEMO-CEO01'
      JOIN hr.employee w ON w.employee_code = 'DEMO-WH01'
    RETURNING goods_loan_id
)
INSERT INTO sales.goods_loan_line (goods_loan_id, line_no, stock_model_id, item_code, description, qty_requested, qty_lent, amount)
SELECT loan.goods_loan_id, 1, m.stock_model_id, m.code, m.name || ' ' || m.size_label, 12, 12, 0
  FROM loan JOIN sales.stock_model m ON m.name = 'กระเบื้อง A เทาด้าน';

INSERT INTO sales.warehouse_doc_counter (prefix, ym, last_seq)
SELECT 'GB', to_char((now() AT TIME ZONE 'Asia/Bangkok')::date, 'YYMM'), 1;
