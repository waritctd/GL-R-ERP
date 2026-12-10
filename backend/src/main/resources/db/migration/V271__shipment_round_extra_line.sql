-- V271: extra lines on a shipment round (#121): samples and catalogues the factory adds to the supplier invoice.
-- Free text per round, tied to no import request and no deal, so they count in no deal's quantity or arrival check.
-- Rollback: DROP TABLE sales.shipment_round_extra_line;
--           DELETE FROM hr.flyway_schema_history WHERE version = '271';  (so Flyway applies it again, not 'missing')

CREATE TABLE sales.shipment_round_extra_line (
    shipment_round_extra_line_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    shipment_round_id            BIGINT NOT NULL REFERENCES sales.shipment_round(shipment_round_id) ON DELETE CASCADE,
    description                  VARCHAR(200) NOT NULL,
    qty                          NUMERIC(12,2) NOT NULL CHECK (qty > 0),
    unit                         VARCHAR(20) NOT NULL,
    created_by                   BIGINT NOT NULL,
    created_at                   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ix_shipment_round_extra_line_round ON sales.shipment_round_extra_line(shipment_round_id);
