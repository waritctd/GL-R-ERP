-- ส่วนเผื่ออัตราแลกเปลี่ยน: a percentage the CEO adds on top of a BOT rate when costing (never when selling).
-- 0 for every currency, so costs do not move until the CEO sets one.
-- Forward only. Rollback: ALTER TABLE sales.fx_rates DROP COLUMN margin_pct, DROP COLUMN margin_updated_by, DROP COLUMN margin_updated_at;
ALTER TABLE sales.fx_rates
    ADD COLUMN margin_pct NUMERIC(5,2) NOT NULL DEFAULT 0
        CONSTRAINT chk_fx_rates_margin_pct CHECK (margin_pct BETWEEN 0 AND 20),
    -- Of their own: the daily BOT fetch rewrites updated_at.
    ADD COLUMN margin_updated_by BIGINT REFERENCES hr.employee (employee_id),
    ADD COLUMN margin_updated_at TIMESTAMPTZ;

COMMENT ON COLUMN sales.fx_rates.margin_pct IS
  'Percent (2.50 = 2.5%) added to a BOT rate for landed cost only. Not applied while source = MANUAL. Set by the CEO, never shown to sales.';
