-- Speed measurements (spec 0025): how long each kind of request takes, in hourly totals. A row never points to a
-- person or a record: route is the endpoint pattern, such as /api/tickets/{id}, never the address that was asked for.
-- Each band counts only the calls inside it, so the bands of a row add up to calls.
-- Rollback: DROP TABLE hr.request_timing;
CREATE TABLE hr.request_timing (
    hour_at    TIMESTAMPTZ NOT NULL,
    method     TEXT        NOT NULL,
    route      TEXT        NOT NULL,
    calls      INTEGER     NOT NULL,
    errors     INTEGER     NOT NULL,
    total_ms   BIGINT      NOT NULL,
    max_ms     INTEGER     NOT NULL,
    le_100     INTEGER     NOT NULL DEFAULT 0,
    le_250     INTEGER     NOT NULL DEFAULT 0,
    le_500     INTEGER     NOT NULL DEFAULT 0,
    le_1000    INTEGER     NOT NULL DEFAULT 0,
    le_2000    INTEGER     NOT NULL DEFAULT 0,
    le_5000    INTEGER     NOT NULL DEFAULT 0,
    le_10000   INTEGER     NOT NULL DEFAULT 0,
    over_10000 INTEGER     NOT NULL DEFAULT 0,
    PRIMARY KEY (hour_at, method, route),
    CONSTRAINT request_timing_bands_add_up CHECK (
        calls = le_100 + le_250 + le_500 + le_1000 + le_2000 + le_5000 + le_10000 + over_10000)
);

COMMENT ON TABLE hr.request_timing IS
    'Request times per hour, method and endpoint pattern, with no person and no record number. Written once a '
    'minute by RequestTimingRecorder, read by ops/onprem/speed-report.sh, kept for 90 days.';
