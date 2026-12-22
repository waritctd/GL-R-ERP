-- ปรับยอดรับเงิน can split one received transfer into a smaller deposit and a goods (BALANCE) receipt.
-- Forward only. Rollback: ALTER TABLE sales.payment_receipt DROP COLUMN split_from_receipt_id;
ALTER TABLE sales.payment_receipt ADD COLUMN split_from_receipt_id BIGINT REFERENCES sales.payment_receipt (receipt_id);

CREATE INDEX ix_payment_receipt_split_from ON sales.payment_receipt (split_from_receipt_id) WHERE split_from_receipt_id IS NOT NULL;

COMMENT ON COLUMN sales.payment_receipt.split_from_receipt_id IS
  'A BALANCE receipt carved out of that deposit receipt by ปรับยอดรับเงิน, same bank transfer.';
