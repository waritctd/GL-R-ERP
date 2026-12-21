-- V269: per-person rights as rows with history (spec 0015, slice S5). One row per person per capability: who gave it, when,
-- and who took it away. The six boolean flags on hr.employee stay and are still honoured (read from both) until S10 drops them.
--
-- Rollback: DROP TABLE hr.employee_grant;

CREATE TABLE hr.employee_grant (
    grant_id    BIGSERIAL PRIMARY KEY,
    employee_id BIGINT NOT NULL REFERENCES hr.employee (employee_id),
    capability  TEXT NOT NULL CHECK (capability IN ('CREATE_QUOTATION', 'MANAGE_ALL_SALES_DOCUMENTS', 'READ_ALL_SALES',
                                                    'ISSUE_TAX_INVOICE', 'ISSUE_BILLING_NOTE', 'SEE_SHOWROOM_ORDERS')),
    granted_by  BIGINT REFERENCES hr.employee (employee_id),
    granted_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    revoked_by  BIGINT REFERENCES hr.employee (employee_id),
    revoked_at  TIMESTAMPTZ,
    note        TEXT
);

CREATE UNIQUE INDEX employee_grant_active_uq ON hr.employee_grant (employee_id, capability) WHERE revoked_at IS NULL;

-- Every flag that is true today becomes a grant row (granted by the system, so granted_by is null).
INSERT INTO hr.employee_grant (employee_id, capability, note)
SELECT employee_id, 'CREATE_QUOTATION', 'backfill' FROM hr.employee WHERE can_create_quotation
UNION ALL
SELECT employee_id, 'MANAGE_ALL_SALES_DOCUMENTS', 'backfill' FROM hr.employee WHERE can_manage_all_sales_documents
UNION ALL
SELECT employee_id, 'READ_ALL_SALES', 'backfill' FROM hr.employee WHERE can_read_all_sales
UNION ALL
SELECT employee_id, 'ISSUE_TAX_INVOICE', 'backfill' FROM hr.employee WHERE can_issue_tax_invoice
UNION ALL
SELECT employee_id, 'ISSUE_BILLING_NOTE', 'backfill' FROM hr.employee WHERE can_issue_billing_note
UNION ALL
SELECT employee_id, 'SEE_SHOWROOM_ORDERS', 'backfill' FROM hr.employee WHERE can_see_showroom_orders;

COMMENT ON TABLE hr.employee_grant IS 'Per-person rights with history; an active row has revoked_at null. Read together with the old hr.employee can_* flags until they are dropped.';
