-- "รับมัดจำ" kind (problem request #126 point 5, Sales Support): ORDER = "บริษัทฯ ขอรับมัดจำ …% เมื่อสั่งซื้อสินค้า"
-- (today's behaviour, goes through an IR), RESERVE = "บริษัทขอรับเงินมัดจำ …% เพื่อยืนยันการจองสินค้า" (stock or incoming
-- goods, no IR). NOT NULL DEFAULT 'ORDER' so every existing row keeps printing exactly what it did.
--
-- Rollback: revert the application code, then
--     ALTER TABLE sales.quotation DROP CONSTRAINT chk_quotation_deposit_kind;
--     ALTER TABLE sales.quotation DROP COLUMN deposit_kind;

ALTER TABLE sales.quotation
    ADD COLUMN deposit_kind TEXT NOT NULL DEFAULT 'ORDER';

ALTER TABLE sales.quotation
    ADD CONSTRAINT chk_quotation_deposit_kind CHECK (deposit_kind IN ('ORDER', 'RESERVE'));

COMMENT ON COLUMN sales.quotation.deposit_kind IS
    'ORDER (เมื่อสั่งซื้อสินค้า, default) or RESERVE (เพื่อยืนยันการจองสินค้า). Changes the printed deposit line only when deposit_percent is above 0 and below 100; RESERVE also defaults the procurement dialog to from-stock (no IR).';
