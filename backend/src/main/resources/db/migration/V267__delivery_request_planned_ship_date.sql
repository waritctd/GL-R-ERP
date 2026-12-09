-- V267: the date the warehouse plans to ship a round (optional, feedback #120). The warehouse may enter it when it passes the
-- round on to the tax invoice issuer, so the issuer can work the queue in ship-date order. It is the warehouse's plan, not
-- the date sales asked for (requested_date, V249).
--
-- Rollback: ALTER TABLE sales.delivery_request DROP COLUMN planned_ship_date;

ALTER TABLE sales.delivery_request ADD COLUMN planned_ship_date DATE;

COMMENT ON COLUMN sales.delivery_request.planned_ship_date IS 'Date the warehouse plans to ship this round, entered when it forwards the round to the tax invoice issuer; null when not given.';
