-- ส่งของออก (request #140) was slow: the "pieces still to deliver" sum looks up delivery_record_item by item_id and
-- delivery_record by delivery_request_id for every line of every request, and neither column had an index, so each
-- lookup scanned the whole table. Rollback: DROP INDEX sales.idx_delivery_record_item_item, sales.idx_delivery_record_request;
CREATE INDEX idx_delivery_record_item_item ON sales.delivery_record_item(item_id);
CREATE INDEX idx_delivery_record_request ON sales.delivery_record(delivery_request_id);
