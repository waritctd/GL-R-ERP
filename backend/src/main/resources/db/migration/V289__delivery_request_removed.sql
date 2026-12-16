-- V289: the warehouse manager can remove a wrongly imported delivery request (request #141, owner ruling 2026-12-16, spec 0026).
--
-- A soft delete: the row stays with who removed it, when and why, and every desk and job page read skips it (removed_at IS NULL).
-- Only a request with no item lines, no delivery record and no planned stop on an open trip may be removed; the service enforces it.
-- delivery_request_event: one kind more, REQUEST_REMOVED, so the history keeps the removal.
--
-- Rollback: ALTER TABLE sales.delivery_request DROP COLUMN removed_at, DROP COLUMN removed_by, DROP COLUMN removed_reason;
-- delete the REQUEST_REMOVED event rows and re-declare chk_delivery_request_event_kind as V287 did.

ALTER TABLE sales.delivery_request
    ADD COLUMN removed_at     TIMESTAMPTZ,
    ADD COLUMN removed_by     BIGINT REFERENCES hr.employee (employee_id),
    ADD COLUMN removed_reason TEXT CONSTRAINT chk_delivery_request_removed_reason CHECK (char_length(removed_reason) BETWEEN 5 AND 1000);
ALTER TABLE sales.delivery_request
    ADD CONSTRAINT chk_delivery_request_removed_all CHECK ((removed_at IS NULL) = (removed_by IS NULL) AND (removed_at IS NULL) = (removed_reason IS NULL));
COMMENT ON COLUMN sales.delivery_request.removed_at IS 'set when the warehouse manager removed a wrongly imported request; every desk and job page read skips it';

DO $$
DECLARE def TEXT;
BEGIN
    SELECT pg_get_constraintdef(oid) INTO def FROM pg_constraint
     WHERE conrelid = 'sales.delivery_request_event'::regclass AND conname = 'chk_delivery_request_event_kind';
    ALTER TABLE sales.delivery_request_event DROP CONSTRAINT chk_delivery_request_event_kind;
    EXECUTE 'ALTER TABLE sales.delivery_request_event ADD CONSTRAINT chk_delivery_request_event_kind '
         || replace(def, '''DELIVERY_UNDONE''::text', '''DELIVERY_UNDONE''::text, ''REQUEST_REMOVED''::text');
END $$;
