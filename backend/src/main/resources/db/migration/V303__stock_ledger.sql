-- The stock ledger (spec 0031). Every change of stock is one event with its lines, written once and never edited.
-- What stands at a place is always the sum of its lines (view stock_on_hand). No quantity is stored anywhere else.

-- One row per รุ่น. Price catalogue rows are replaced at each price import, so the tie is the catalogue's natural key.
CREATE TABLE sales.stock_model (
    stock_model_id     BIGSERIAL     PRIMARY KEY,
    brand              TEXT          NOT NULL CHECK (btrim(brand) <> ''),
    code               TEXT          NOT NULL DEFAULT '',
    size_label         TEXT          NOT NULL DEFAULT '',
    grade              TEXT          NOT NULL DEFAULT '',
    surface            TEXT          NOT NULL DEFAULT '',
    name               TEXT          NOT NULL,
    collection         TEXT,
    color              TEXT,
    look               TEXT,
    pcs_per_sqm        NUMERIC(12,6) CHECK (pcs_per_sqm > 0),
    pcs_per_box        NUMERIC(10,2) CHECK (pcs_per_box > 0),
    catalog_factory_id BIGINT        REFERENCES price_catalog.factories (factory_id),
    catalog_code       TEXT,
    catalog_grade      TEXT,
    catalog_size_raw   TEXT,
    catalog_surface    TEXT,
    counted_at         TIMESTAMPTZ,
    counted_by         BIGINT        REFERENCES hr.employee (employee_id),
    created_by         BIGINT        NOT NULL REFERENCES hr.employee (employee_id),
    created_at         TIMESTAMPTZ   NOT NULL DEFAULT now(),
    archived_at        TIMESTAMPTZ,
    CONSTRAINT chk_stock_model_named CHECK (btrim(code) <> '' OR btrim(name) <> ''),
    CONSTRAINT chk_stock_model_catalog_key CHECK ((catalog_factory_id IS NULL) = (catalog_code IS NULL)),
    CONSTRAINT chk_stock_model_counted CHECK ((counted_at IS NULL) = (counted_by IS NULL))
);
CREATE UNIQUE INDEX uq_stock_model_code ON sales.stock_model
    (upper(btrim(brand)), upper(btrim(code)), upper(btrim(size_label)), upper(btrim(grade)), upper(btrim(surface)))
    WHERE btrim(code) <> '';
CREATE UNIQUE INDEX uq_stock_model_name ON sales.stock_model
    (upper(btrim(brand)), upper(btrim(name)), upper(btrim(size_label)), upper(btrim(grade)), upper(btrim(surface)))
    WHERE btrim(code) = '';
CREATE UNIQUE INDEX uq_stock_model_catalog_key ON sales.stock_model
    (catalog_factory_id, catalog_code, catalog_grade, catalog_size_raw, catalog_surface) NULLS NOT DISTINCT
    WHERE catalog_factory_id IS NOT NULL;

COMMENT ON COLUMN sales.stock_model.counted_at IS 'NULL means ยังไม่นับ: the numbers came from the Stock Excel and nobody has counted the goods yet.';

-- No place is seeded: the opening load creates them, so no real shop name is in the repository.
CREATE TABLE sales.stock_place (
    stock_place_id BIGSERIAL PRIMARY KEY,
    kind           TEXT      NOT NULL CHECK (kind IN ('WAREHOUSE', 'PORT', 'SHOP', 'SHOWROOM')),
    name           TEXT      NOT NULL UNIQUE CHECK (btrim(name) <> ''),
    sort_order     INTEGER   NOT NULL DEFAULT 0,
    archived_at    TIMESTAMPTZ
);

CREATE TABLE sales.stock_event (
    stock_event_id    BIGSERIAL   PRIMARY KEY,
    type              TEXT        NOT NULL CHECK (type IN (
        'OPENING', 'RECEIPT', 'RECEIPT_CORRECTION', 'DELIVERY', 'LOAN_OUT', 'LOAN_RETURN', 'RETURN', 'TRANSFER',
        'BREAKAGE', 'SAMPLE_CUT', 'SHOWROOM', 'CONSIGN_SALE', 'COUNT', 'REVERSAL')),
    occurred_on       DATE        NOT NULL,
    reason            TEXT,
    source_type       TEXT,
    source_id         BIGINT,
    request_key       TEXT        NOT NULL UNIQUE CHECK (btrim(request_key) <> ''),
    reverses_event_id BIGINT      UNIQUE REFERENCES sales.stock_event (stock_event_id),
    created_by        BIGINT      NOT NULL REFERENCES hr.employee (employee_id),
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT chk_stock_event_source CHECK ((source_type IS NULL) = (source_id IS NULL)),
    CONSTRAINT chk_stock_event_reversal CHECK ((type = 'REVERSAL') = (reverses_event_id IS NOT NULL)),
    CONSTRAINT chk_stock_event_reason CHECK (
        type NOT IN ('OPENING', 'RECEIPT_CORRECTION', 'RETURN', 'TRANSFER', 'BREAKAGE', 'SAMPLE_CUT', 'SHOWROOM', 'REVERSAL')
        OR (reason IS NOT NULL AND btrim(reason) <> ''))
);

CREATE TABLE sales.stock_movement (
    stock_movement_id BIGSERIAL     PRIMARY KEY,
    stock_event_id    BIGINT        NOT NULL REFERENCES sales.stock_event (stock_event_id),
    stock_model_id    BIGINT        NOT NULL REFERENCES sales.stock_model (stock_model_id),
    stock_place_id    BIGINT        NOT NULL REFERENCES sales.stock_place (stock_place_id),
    qty_delta         NUMERIC(14,2) NOT NULL CHECK (qty_delta <> 0),
    CONSTRAINT uq_stock_movement_line UNIQUE (stock_event_id, stock_model_id, stock_place_id)
);
CREATE INDEX idx_stock_movement_model_place ON sales.stock_movement (stock_model_id, stock_place_id) INCLUDE (qty_delta);

CREATE VIEW sales.stock_on_hand AS
SELECT stock_model_id, stock_place_id, sum(qty_delta) AS qty
  FROM sales.stock_movement
 GROUP BY stock_model_id, stock_place_id;

COMMENT ON VIEW sales.stock_on_hand IS 'The only source of a current quantity, in แผ่น. A model and place with no row reads as 0. May be negative.';

-- Append only, as hr.audit_log (V18). A mistake is undone by a REVERSAL event.
CREATE FUNCTION sales.stock_ledger_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION '%.% is append only: % is not permitted', TG_TABLE_SCHEMA, TG_TABLE_NAME, TG_OP;
END $$;
CREATE TRIGGER trg_stock_event_immutable BEFORE UPDATE OR DELETE ON sales.stock_event
    FOR EACH ROW EXECUTE FUNCTION sales.stock_ledger_immutable();
CREATE TRIGGER trg_stock_event_no_truncate BEFORE TRUNCATE ON sales.stock_event
    FOR EACH STATEMENT EXECUTE FUNCTION sales.stock_ledger_immutable();
CREATE TRIGGER trg_stock_movement_immutable BEFORE UPDATE OR DELETE ON sales.stock_movement
    FOR EACH ROW EXECUTE FUNCTION sales.stock_ledger_immutable();
CREATE TRIGGER trg_stock_movement_no_truncate BEFORE TRUNCATE ON sales.stock_movement
    FOR EACH STATEMENT EXECUTE FUNCTION sales.stock_ledger_immutable();
