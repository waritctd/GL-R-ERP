-- A pricing request may be raised before its job is known (request #131). The job is tied on later
-- (POST /api/pricing-requests/{id}/link); until then the request and its events carry no ticket.
ALTER TABLE sales.pricing_request       ALTER COLUMN ticket_id DROP NOT NULL;
ALTER TABLE sales.pricing_request_event ALTER COLUMN ticket_id DROP NOT NULL;
