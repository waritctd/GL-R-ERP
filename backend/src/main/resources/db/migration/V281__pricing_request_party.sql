-- V281: a price request may name the contractor it is for (request #129).
-- A job with several bidding ผู้รับเหมา can now ask for a price while each bidder already holds a direct
-- quotation. The quotation made from the request must go to that bidder (its customer, its number family)
-- and replace only that bidder's earlier quotation. NULL = the job's own customer, as before.
-- Rollback: ALTER TABLE sales.pricing_request DROP COLUMN party_id;

ALTER TABLE sales.pricing_request
    ADD COLUMN party_id BIGINT REFERENCES sales.deal_party(party_id);

CREATE INDEX idx_pricing_request_party ON sales.pricing_request(party_id) WHERE party_id IS NOT NULL;

COMMENT ON COLUMN sales.pricing_request.party_id IS
    'The bidding contractor this price request is for (sales.deal_party). NULL: the deal''s own customer.';
