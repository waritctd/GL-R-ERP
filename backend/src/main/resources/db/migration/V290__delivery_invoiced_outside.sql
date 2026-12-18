-- Spec 0028 slice 3: a round the rep marks "ออกใบกำกับนอกระบบแล้ว" may be invoiced before the warehouse check.
-- warehouse_checked_at records the check on its own (step 12), apart from the status.
ALTER TABLE sales.delivery_request
    ADD COLUMN invoiced_outside boolean NOT NULL DEFAULT false,
    ADD COLUMN warehouse_checked_at timestamptz;

-- Rounds already past the check (the rule the job path used before) read as checked at their forward time.
UPDATE sales.delivery_request
   SET warehouse_checked_at = COALESCE(forwarded_at, sent_at, invoiced_at, now())
 WHERE status IN ('FORWARDED', 'INVOICED') OR planned_ship_date IS NOT NULL;
