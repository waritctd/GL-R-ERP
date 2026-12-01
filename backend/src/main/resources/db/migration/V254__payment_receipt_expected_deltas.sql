-- V254: what a typed receipt did to the deal's expected payments, [{id, added, closed}] as delivery_request.expected_deltas
-- (V236) holds for a tax invoice's receipt. Correcting a confirmed deposit (แก้ยอดรับมัดจำ) reverses exactly this and
-- applies the new amount. NULL on every receipt recorded before V254: its allocation is unknown. '[]' = touched none.
ALTER TABLE sales.payment_receipt ADD COLUMN IF NOT EXISTS expected_deltas JSONB;
