-- Demo only (this folder is never in production's Flyway locations): made up stock, so สต็อก has something to show: several places, a move, a loan, a negative place, a model with
-- no code and no rates, and a model with no stock.
INSERT INTO sales.stock_place (kind, name, sort_order) VALUES
    ('WAREHOUSE', 'โกดังตัวอย่าง ก', 1), ('WAREHOUSE', 'โกดังตัวอย่าง ข', 2), ('SHOWROOM', 'โชว์รูมตัวอย่าง', 3),
    ('WAREHOUSE', 'ยังไม่ระบุที่เก็บ', 99);

INSERT INTO sales.stock_model (brand, code, size_label, name, collection, pcs_per_sqm, pcs_per_box, created_by)
SELECT v.brand, v.code, v.size_label, v.name, v.collection, v.per_sqm, v.per_box, e.employee_id
  FROM (VALUES
        ('Aurora', 'TL-6060-GY01', '60x60', 'กระเบื้อง A เทาด้าน', 'Stone', 2.78, 4),
        ('Aurora', 'TL-6060-GY07', '60x60', 'กระเบื้อง B เทาเข้ม', 'Stone', 2.78, 4),
        ('Aurora', 'TL-3060-GY03', '30x60', 'กระเบื้อง C เทาอ่อน', 'Stone', 5.56, NULL),
        ('Lumen', '', '30x30', 'กระเบื้อง D โมเสกขาว', NULL, NULL, NULL),
        ('Lumen', 'TL-8080-GY09', '80x80', 'กระเบื้อง E เทาควัน', 'Concrete', 1.5625, 3)
       ) AS v(brand, code, size_label, name, collection, per_sqm, per_box)
  JOIN hr.employee e ON e.employee_code = 'DEMO-CEO01';

INSERT INTO sales.stock_event (type, occurred_on, reason, request_key, created_by)
SELECT v.type, (now() AT TIME ZONE 'Asia/Bangkok')::date, v.reason, v.request_key, e.employee_id
  FROM (VALUES (1, 'OPENING', 'stock-demo.xlsx', 'demo:opening'), (2, 'LOAN_OUT', NULL, 'demo:loan'),
               (3, 'TRANSFER', 'ย้ายไปรวมกับล็อตเดิม', 'demo:transfer'), (4, 'DELIVERY', NULL, 'demo:delivery')
       ) AS v(n, type, reason, request_key)
  JOIN hr.employee e ON e.employee_code = 'DEMO-CEO01'
 ORDER BY v.n;

INSERT INTO sales.stock_movement (stock_event_id, stock_model_id, stock_place_id, qty_delta)
SELECT e.stock_event_id, m.stock_model_id, p.stock_place_id, v.qty
  FROM (VALUES
        (1, 'demo:opening', 'กระเบื้อง A เทาด้าน', 'โกดังตัวอย่าง ก', 300), (2, 'demo:opening', 'กระเบื้อง A เทาด้าน', 'โกดังตัวอย่าง ข', 20),
        (3, 'demo:opening', 'กระเบื้อง A เทาด้าน', 'ยังไม่ระบุที่เก็บ', 12), (4, 'demo:opening', 'กระเบื้อง B เทาเข้ม', 'โกดังตัวอย่าง ก', 12),
        (5, 'demo:opening', 'กระเบื้อง B เทาเข้ม', 'โกดังตัวอย่าง ข', 60), (6, 'demo:opening', 'กระเบื้อง C เทาอ่อน', 'โกดังตัวอย่าง ก', 96),
        (7, 'demo:opening', 'กระเบื้อง D โมเสกขาว', 'โชว์รูมตัวอย่าง', 45), (8, 'demo:loan', 'กระเบื้อง A เทาด้าน', 'โกดังตัวอย่าง ก', -12),
        (9, 'demo:transfer', 'กระเบื้อง A เทาด้าน', 'โกดังตัวอย่าง ก', -40), (10, 'demo:transfer', 'กระเบื้อง A เทาด้าน', 'โกดังตัวอย่าง ข', 40),
        (11, 'demo:delivery', 'กระเบื้อง B เทาเข้ม', 'โกดังตัวอย่าง ก', -20)
       ) AS v(n, request_key, model, place, qty)
  JOIN sales.stock_event e ON e.request_key = v.request_key
  JOIN sales.stock_model m ON m.name = v.model
  JOIN sales.stock_place p ON p.name = v.place
 ORDER BY v.n;
