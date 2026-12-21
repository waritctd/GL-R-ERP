-- HISTORICAL payroll periods: a month paid outside the ERP (the accountant's workbook), kept only so an
-- employee or HR can download that month's payslip and salary certificate.
--
-- Its money is already in hr.payroll_year_to_date_seed (see V114 / hr.payroll_seed_coverage), so every
-- money, tax and SSO query skips HISTORICAL exactly as it skips VOID. Counting it would add the month's
-- income, withholding and SSO to the year a second time. The app treats the period as read only: no
-- process, no input draft, no payslip email, no bank/PND1/SSO file (PayrollService, PayslipDistributionService).
--
-- V1 created status as free VARCHAR with no CHECK. Money queries now filter with NOT IN ('VOID',
-- 'HISTORICAL'), so a misspelt status on a hand-loaded row would silently count as paid money. The CHECK
-- below closes that. NOT VALID: it guards every new or updated row without rescanning rows already there.
--
-- No data changes here. Loading historical months is a separate, owner-approved step.

ALTER TABLE hr.payroll_period
    DROP CONSTRAINT IF EXISTS chk_payroll_period_status;

ALTER TABLE hr.payroll_period
    ADD CONSTRAINT chk_payroll_period_status
        CHECK (status IN ('OPEN', 'PROCESSED', 'VOID', 'HISTORICAL')) NOT VALID;

COMMENT ON COLUMN hr.payroll_period.status IS
    'PROCESSED = run in the ERP. VOID = cancelled run, ignored. HISTORICAL = paid outside the ERP and already '
    'in hr.payroll_year_to_date_seed: payslip and certificate only, never counted in money, tax or SSO. '
    'OPEN = V1 default, unused.';
