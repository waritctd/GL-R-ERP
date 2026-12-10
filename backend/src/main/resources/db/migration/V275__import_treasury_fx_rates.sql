-- V275: import treasury slice T5 (spec 0016, request #122 item 5): bank transfer (TT) rates per bank, currency and day,
-- and the read log that feeds the "which bank failed and when" message (kept 30 days by the job).
-- Rollback: DROP TABLE sales.bank_fx_read_log;
--           DROP TABLE sales.bank_fx_rate;
--           DELETE FROM hr.flyway_schema_history WHERE version = '275';  (so Flyway applies it again, not 'missing')

CREATE TABLE sales.bank_fx_rate (
    bank_fx_rate_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    bank            VARCHAR(10) NOT NULL CHECK (bank IN ('KBANK', 'UOB')),
    currency        VARCHAR(3) NOT NULL CHECK (currency IN ('USD', 'EUR')),
    rate_date       DATE NOT NULL,
    buying_tt       NUMERIC(12,6) NOT NULL CHECK (buying_tt > 0),
    selling_tt      NUMERIC(12,6) NOT NULL CHECK (selling_tt > 0),
    source          VARCHAR(5) NOT NULL CHECK (source IN ('WEB', 'TYPED')),
    read_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    typed_by        BIGINT REFERENCES hr.employee(employee_id),
    CONSTRAINT uq_bank_fx_rate_day UNIQUE (bank, currency, rate_date),
    CONSTRAINT ck_bank_fx_rate_typed CHECK ((source = 'TYPED') = (typed_by IS NOT NULL))
);

CREATE TABLE sales.bank_fx_read_log (
    bank_fx_read_log_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    bank                VARCHAR(10) NOT NULL,
    tried_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
    ok                  BOOLEAN NOT NULL,
    error               TEXT
);

CREATE INDEX ix_bank_fx_read_log_bank ON sales.bank_fx_read_log(bank, tried_at DESC);
