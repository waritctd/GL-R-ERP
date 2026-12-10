-- Rights live only in hr.employee_grant (spec 0015 S10). Prod grants matched the flags exactly before this ran.
-- Rollback: ALTER TABLE hr.employee ADD COLUMN <name> BOOLEAN NOT NULL DEFAULT FALSE for each; refill from active grants.
ALTER TABLE hr.employee
    DROP COLUMN can_create_quotation,
    DROP COLUMN can_manage_all_sales_documents,
    DROP COLUMN can_read_all_sales,
    DROP COLUMN can_issue_tax_invoice,
    DROP COLUMN can_issue_billing_note,
    DROP COLUMN can_see_showroom_orders;

COMMENT ON TABLE hr.employee_grant IS 'Per-person rights with history; an active row has revoked_at null. The only place rights are read from.';
