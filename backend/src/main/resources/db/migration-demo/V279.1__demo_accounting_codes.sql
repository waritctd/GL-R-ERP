-- Demo only: made-up accounting customer codes so the รหัสลูกค้า picker has rows to choose from.
INSERT INTO customers.accounting_code (code, name, tax_id) VALUES
    ('D010', 'บริษัท เดโม เอ็นจิเนียริ่ง จำกัด', '0105560000082'),
    ('S001', 'บริษัท สมมติก้าวไกล คอนสตรัคชั่น จำกัด', '0105565012345'),
    ('S002-1', 'บริษัท สมมติ ดีเวลลอปเมนท์ จำกัด', '0105556789012'),
    ('S003', 'บริษัท สมมติ ดีไซน์ กรุ๊ป จำกัด', NULL)
ON CONFLICT (code) DO NOTHING;
