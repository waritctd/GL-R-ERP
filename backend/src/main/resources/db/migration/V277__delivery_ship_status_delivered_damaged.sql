-- V277: two more delivery statuses the warehouse asked for (problem request #124): DELIVERED and DAMAGED
-- (goods damaged, waiting for a replacement). They are labels on the round; recording delivered quantities is unchanged.
--
-- Rollback: set rows holding the two codes to 'OTHER' (delivery_request only; the event history is insert only), then
-- re-declare the two constraints as V268 did.

ALTER TABLE sales.delivery_request DROP CONSTRAINT chk_delivery_request_ship_status;
ALTER TABLE sales.delivery_request ADD CONSTRAINT chk_delivery_request_ship_status CHECK (ship_status IN
    ('BY_ROUND','PICKUP_WAREHOUSE','PICKUP_SHOWROOM','DELIVERED','DAMAGED','DOC_CORRECTED','CANCELLED','OTHER'));

ALTER TABLE sales.delivery_request_event DROP CONSTRAINT chk_delivery_request_event_status;
ALTER TABLE sales.delivery_request_event ADD CONSTRAINT chk_delivery_request_event_status CHECK (ship_status IN
    ('BY_ROUND','PICKUP_WAREHOUSE','PICKUP_SHOWROOM','DELIVERED','DAMAGED','DOC_CORRECTED','CANCELLED','OTHER'));
