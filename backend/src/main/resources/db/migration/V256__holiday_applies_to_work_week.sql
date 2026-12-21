-- Feedback #92: a holiday may apply to one work week only. When a public holiday falls on a Saturday,
-- staff whose schedule includes Saturday are off that Saturday and work the weekday substitute.
-- FIVE_DAY = schedules without Saturday, SIX_DAY = schedules with Saturday. Existing rows stay ALL.
ALTER TABLE hr.holiday
    ADD COLUMN IF NOT EXISTS applies_to VARCHAR(10) NOT NULL DEFAULT 'ALL'
    CONSTRAINT holiday_applies_to_check CHECK (applies_to IN ('ALL', 'FIVE_DAY', 'SIX_DAY'));

-- 5 Dec 2026 (Saturday) and its substitute on Monday 7 Dec. Only where the bank row exists, so an unloaded
-- calendar (a fresh database) gains nothing.
UPDATE hr.holiday SET applies_to = 'FIVE_DAY'
 WHERE holiday_date = DATE '2026-12-07' AND source = 'BANK';

INSERT INTO hr.holiday (holiday_date, name_th, source, applies_to)
SELECT DATE '2026-12-05', 'วันพ่อแห่งชาติ (พนักงานทำงานจันทร์-เสาร์)', 'COMPANY', 'SIX_DAY'
 WHERE EXISTS (SELECT 1 FROM hr.holiday WHERE holiday_date = DATE '2026-12-07' AND applies_to = 'FIVE_DAY')
ON CONFLICT (holiday_date) DO NOTHING;
