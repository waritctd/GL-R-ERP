-- V273: import treasury slice T1 (spec 0016, request #122 item 6): a file box per factory for the latest price list and
-- sales conditions, newest first, with history. Bytes live in hr.file_attachment (+ blob); this table is the box.
-- A removed file keeps its row (removed_by / removed_at) and is hidden from lists.
-- Rollback: DROP TABLE sales.factory_file;
--           DELETE FROM hr.flyway_schema_history WHERE version = '273';  (so Flyway applies it again, not 'missing')

CREATE TABLE sales.factory_file (
    factory_file_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    factory_id      BIGINT NOT NULL REFERENCES price_catalog.factories(factory_id),
    kind            VARCHAR(20) NOT NULL CHECK (kind IN ('PRICE_LIST', 'CONDITIONS')),
    attachment_id   BIGINT NOT NULL REFERENCES hr.file_attachment(attachment_id),
    note            VARCHAR(255),
    valid_from      DATE,
    uploaded_by     BIGINT NOT NULL REFERENCES hr.employee(employee_id),
    uploaded_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    removed_by      BIGINT REFERENCES hr.employee(employee_id),
    removed_at      TIMESTAMPTZ,
    CONSTRAINT ck_factory_file_removed CHECK ((removed_by IS NULL) = (removed_at IS NULL))
);

CREATE INDEX ix_factory_file_box ON sales.factory_file(factory_id, kind, uploaded_at DESC) WHERE removed_at IS NULL;
