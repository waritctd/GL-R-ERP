-- V270: the date a sea shipment is expected at Singapore (เรือถึงสิงคโปร์), set by import staff on the round (#121).
-- Rollback: ALTER TABLE sales.shipment_round DROP COLUMN eta_singapore_on;
--           DELETE FROM hr.flyway_schema_history WHERE version = '270';  (so Flyway applies it again, not 'missing')

ALTER TABLE sales.shipment_round ADD COLUMN eta_singapore_on DATE;
