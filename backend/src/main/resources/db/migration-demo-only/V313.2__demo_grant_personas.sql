-- Demo only (this folder is never in production's Flyway locations): three logins for the rights that come from a
-- person's grant or title, not from their division's role. Made up people; same BCrypt hash as V21 (Demo@2026).
--   Sales Support   - SA, ordinary staff, the five grants the real Sales Support team holds.
--   Warehouse manager - WH, title starting with ผู้จัดการ (WarehouseStaff#isManager). DEMO-WH01 is then ordinary staff.
--   Tax invoice issuer - QC, ISSUE_TAX_INVOICE only. The grant also makes them a money recorder (MoneyRecorder).
-- No salary, so payroll never picks them up (see V139).
INSERT INTO hr.position (source_code, name_th) VALUES
    ('DEMO-WHMGR', 'ผู้จัดการคลังสินค้า (สาธิต)')
ON CONFLICT (source_code) DO NOTHING;

INSERT INTO hr.employee (
    employee_code, first_name_th, last_name_th, email,
    division_id, position_id, password_hash, must_change_password, is_active, hire_date
)
SELECT v.employee_code, '[DEMO]', v.last_name_th, v.email,
       d.division_id, p.position_id,
       '$2y$10$dgX94V4KgoGZzoiJPGiA9.Xa3M1GLBph8x1yOyTPqr8c9DPF4Fkt2',
       FALSE, TRUE, (CURRENT_DATE - INTERVAL '3 years')::date
FROM (VALUES
    ('DEMO-SUP01', 'ฝ่ายสนับสนุนการขาย', 'demo.salessupport@demo.invalid',     'SA', 'DEMO-STAFF'),
    ('DEMO-WHM01', 'ผู้จัดการคลังสินค้า',   'demo.warehousemanager@demo.invalid', 'WH', 'DEMO-WHMGR'),
    ('DEMO-TAX01', 'ผู้ออกใบกำกับภาษี',    'demo.taxissuer@demo.invalid',        'QC', 'DEMO-STAFF')
) AS v(employee_code, last_name_th, email, division_code, position_code)
JOIN hr.division d ON d.source_code = v.division_code
JOIN hr.position p ON p.source_code = v.position_code
ON CONFLICT (employee_code) DO NOTHING;

INSERT INTO hr.employee_grant (employee_id, capability, note)
SELECT e.employee_id, v.capability, 'demo seed'
FROM (VALUES
    ('DEMO-SUP01', 'MANAGE_ALL_SALES_DOCUMENTS'),
    ('DEMO-SUP01', 'READ_ALL_SALES'),
    ('DEMO-SUP01', 'ISSUE_TAX_INVOICE'),
    ('DEMO-SUP01', 'ISSUE_BILLING_NOTE'),
    ('DEMO-SUP01', 'CREATE_QUOTATION'),
    ('DEMO-TAX01', 'ISSUE_TAX_INVOICE')
) AS v(employee_code, capability)
JOIN hr.employee e ON e.employee_code = v.employee_code
ON CONFLICT (employee_id, capability) WHERE revoked_at IS NULL DO NOTHING;
