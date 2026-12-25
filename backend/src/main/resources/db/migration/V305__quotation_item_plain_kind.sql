-- #155: what a PLAIN (สินค้า/บริการอื่น) row is. It decides which หมายเหตุ a Thai quotation with no tile row prints.
-- NULL = every row saved before this column (and every TILE / ADJUSTMENT row): the notes print as they always did.
ALTER TABLE sales.quotation_item
    ADD COLUMN plain_kind VARCHAR(20),
    ADD CONSTRAINT ck_quotation_item_plain_kind
        CHECK (plain_kind IS NULL OR (line_type = 'PLAIN' AND plain_kind IN ('FREIGHT', 'CUTTING', 'OTHER')));
