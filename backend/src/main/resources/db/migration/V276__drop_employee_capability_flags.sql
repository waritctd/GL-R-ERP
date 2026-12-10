-- Rights live only in hr.employee_grant (spec 0015 S10). Prod grants matched the flags exactly before this ran.
-- Rollback: ALTER TABLE hr.employee ADD COLUMN <name> BOOLEAN NOT NULL DEFAULT FALSE for each; refill from active grants.
-- Keep any right that is set only on a flag, so the drop loses nothing.
INSERT INTO hr.employee_grant (employee_id, capability, note)
SELECT employee_id, 'CREATE_QUOTATION', 'backfill' FROM hr.employee WHERE can_create_quotation
ON CONFLICT (employee_id, capability) WHERE revoked_at IS NULL DO NOTHING;

INSERT INTO hr.employee_grant (employee_id, capability, note)
SELECT employee_id, 'MANAGE_ALL_SALES_DOCUMENTS', 'backfill' FROM hr.employee WHERE can_manage_all_sales_documents
ON CONFLICT (employee_id, capability) WHERE revoked_at IS NULL DO NOTHING;

INSERT INTO hr.employee_grant (employee_id, capability, note)
SELECT employee_id, 'READ_ALL_SALES', 'backfill' FROM hr.employee WHERE can_read_all_sales
ON CONFLICT (employee_id, capability) WHERE revoked_at IS NULL DO NOTHING;

INSERT INTO hr.employee_grant (employee_id, capability, note)
SELECT employee_id, 'ISSUE_TAX_INVOICE', 'backfill' FROM hr.employee WHERE can_issue_tax_invoice
ON CONFLICT (employee_id, capability) WHERE revoked_at IS NULL DO NOTHING;

INSERT INTO hr.employee_grant (employee_id, capability, note)
SELECT employee_id, 'ISSUE_BILLING_NOTE', 'backfill' FROM hr.employee WHERE can_issue_billing_note
ON CONFLICT (employee_id, capability) WHERE revoked_at IS NULL DO NOTHING;

INSERT INTO hr.employee_grant (employee_id, capability, note)
SELECT employee_id, 'SEE_SHOWROOM_ORDERS', 'backfill' FROM hr.employee WHERE can_see_showroom_orders
ON CONFLICT (employee_id, capability) WHERE revoked_at IS NULL DO NOTHING;

ALTER TABLE hr.employee
    DROP COLUMN can_create_quotation,
    DROP COLUMN can_manage_all_sales_documents,
    DROP COLUMN can_read_all_sales,
    DROP COLUMN can_issue_tax_invoice,
    DROP COLUMN can_issue_billing_note,
    DROP COLUMN can_see_showroom_orders;

COMMENT ON TABLE hr.employee_grant IS 'Per-person rights with history; an active row has revoked_at null. The only place rights are read from.';
