-- ใบยืมสินค้า (F-WH-012(1)) and ใบรับคืนสินค้า (F-WH-001(2)), spec 0032. What is still out, overdue and fully returned are never
-- stored: they are worked out from the lines of the returns that are not cancelled. Stock moves only through the ledger (V297).
-- Rollback of the backend leaves these tables unused; loans issued by then stay in the ledger as movements.
SET search_path TO sales;

-- The last number per paper and month. It only ever grows, so a cancelled number is never reused.
CREATE TABLE sales.warehouse_doc_counter (
    prefix   VARCHAR(4) NOT NULL CHECK (prefix IN ('GB', 'GT')),
    ym       CHAR(4)    NOT NULL,
    last_seq INTEGER    NOT NULL CHECK (last_seq >= 0),
    PRIMARY KEY (prefix, ym)
);

CREATE TABLE sales.goods_loan (
    goods_loan_id   BIGSERIAL     PRIMARY KEY,
    doc_number      TEXT          NOT NULL UNIQUE,
    client_key      UUID          NOT NULL UNIQUE,
    request_hash    TEXT          NOT NULL,
    ticket_id       BIGINT        REFERENCES sales.ticket (ticket_id),
    borrower_id     BIGINT        NOT NULL REFERENCES hr.employee (employee_id),
    borrower_name   TEXT          NOT NULL,
    borrower_phone  TEXT,
    holder_kind     TEXT          NOT NULL CHECK (holder_kind IN ('CUSTOMER', 'SHOP', 'INTERNAL')),
    customer_code   TEXT,
    holder_name     TEXT,
    address         TEXT,
    contact_name    TEXT,
    qt_number       TEXT,
    reference       TEXT,
    stock_place_id  BIGINT        NOT NULL REFERENCES sales.stock_place (stock_place_id),
    loaned_on       DATE          NOT NULL,
    original_due_on DATE          NOT NULL,
    due_on          DATE          NOT NULL,
    note            TEXT,
    net_amount      NUMERIC(14,2) NOT NULL,
    vat_amount      NUMERIC(14,2) NOT NULL,
    total_amount    NUMERIC(14,2) NOT NULL,
    status          TEXT          NOT NULL DEFAULT 'ISSUED' CHECK (status IN ('ISSUED', 'WRITTEN_OFF', 'CANCELLED')),
    stock_event_id  BIGINT        REFERENCES sales.stock_event (stock_event_id),
    issued_by       BIGINT        NOT NULL REFERENCES hr.employee (employee_id),
    issued_at       TIMESTAMPTZ   NOT NULL DEFAULT now(),
    cancelled_by    BIGINT        REFERENCES hr.employee (employee_id),
    cancelled_at    TIMESTAMPTZ,
    cancel_reason   TEXT,
    CONSTRAINT chk_goods_loan_holder CHECK (holder_kind = 'INTERNAL' OR btrim(COALESCE(holder_name, '')) <> ''),
    CONSTRAINT chk_goods_loan_due CHECK (original_due_on >= loaned_on AND due_on >= original_due_on),
    CONSTRAINT chk_goods_loan_cancel CHECK ((status = 'CANCELLED') = (cancelled_at IS NOT NULL))
);
COMMENT ON COLUMN sales.goods_loan.stock_event_id IS 'NULL only when every line was typed in, so no stock moved.';
CREATE INDEX idx_goods_loan_due ON sales.goods_loan (due_on) WHERE status = 'ISSUED';
CREATE INDEX idx_goods_loan_ticket ON sales.goods_loan (ticket_id) WHERE ticket_id IS NOT NULL;

CREATE TABLE sales.goods_loan_line (
    goods_loan_line_id BIGSERIAL     PRIMARY KEY,
    goods_loan_id      BIGINT        NOT NULL REFERENCES sales.goods_loan (goods_loan_id),
    line_no            SMALLINT      NOT NULL,
    stock_model_id     BIGINT        REFERENCES sales.stock_model (stock_model_id),
    item_code          TEXT,
    description        TEXT          NOT NULL,
    qty_requested      NUMERIC(12,2) NOT NULL,
    qty_lent           NUMERIC(12,2) NOT NULL,
    unit_price         NUMERIC(14,4) CHECK (unit_price >= 0),
    amount             NUMERIC(14,2) NOT NULL,
    line_note          TEXT,
    CONSTRAINT uq_goods_loan_line_no UNIQUE (goods_loan_id, line_no),
    CONSTRAINT uq_goods_loan_line_model UNIQUE (goods_loan_id, stock_model_id),
    CONSTRAINT chk_goods_loan_line_qty CHECK (qty_lent > 0 AND qty_lent <= qty_requested)
);

-- What happened to a loan after it was issued, apart from its returns and its cancel. Only ever added to.
CREATE TABLE sales.goods_loan_log (
    goods_loan_log_id BIGSERIAL     PRIMARY KEY,
    goods_loan_id     BIGINT        NOT NULL REFERENCES sales.goods_loan (goods_loan_id),
    kind              TEXT          NOT NULL CHECK (kind IN ('EXTENDED', 'WRITTEN_OFF', 'REOPENED')),
    old_due_on        DATE,
    new_due_on        DATE,
    write_off_kind    TEXT          CHECK (write_off_kind IN ('LOST', 'BOUGHT', 'OTHER')),
    qty               NUMERIC(12,2),
    reason            TEXT          NOT NULL,
    actor_id          BIGINT        NOT NULL REFERENCES hr.employee (employee_id),
    created_at        TIMESTAMPTZ   NOT NULL DEFAULT now(),
    CONSTRAINT chk_goods_loan_log_extended CHECK ((kind = 'EXTENDED') = (old_due_on IS NOT NULL AND new_due_on IS NOT NULL)),
    CONSTRAINT chk_goods_loan_log_write_off CHECK ((kind = 'WRITTEN_OFF') = (write_off_kind IS NOT NULL))
);
CREATE INDEX idx_goods_loan_log_loan ON sales.goods_loan_log (goods_loan_id);

CREATE TABLE sales.goods_return (
    goods_return_id  BIGSERIAL   PRIMARY KEY,
    doc_number       TEXT        NOT NULL UNIQUE,
    client_key       UUID        NOT NULL UNIQUE,
    request_hash     TEXT        NOT NULL,
    source           TEXT        NOT NULL CHECK (source IN ('LOAN', 'PILE', 'CUSTOMER')),
    goods_loan_id    BIGINT      REFERENCES sales.goods_loan (goods_loan_id),
    ticket_id        BIGINT      REFERENCES sales.ticket (ticket_id),
    customer_code    TEXT,
    customer_name    TEXT,
    address          TEXT,
    contact_name     TEXT,
    returned_by_name TEXT,
    stock_place_id   BIGINT      NOT NULL REFERENCES sales.stock_place (stock_place_id),
    returned_on      DATE        NOT NULL,
    note             TEXT,
    status           TEXT        NOT NULL DEFAULT 'ISSUED' CHECK (status IN ('ISSUED', 'CANCELLED')),
    stock_event_id   BIGINT      REFERENCES sales.stock_event (stock_event_id),
    issued_by        BIGINT      NOT NULL REFERENCES hr.employee (employee_id),
    issued_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    cancelled_by     BIGINT      REFERENCES hr.employee (employee_id),
    cancelled_at     TIMESTAMPTZ,
    cancel_reason    TEXT,
    CONSTRAINT chk_goods_return_loan CHECK ((source = 'LOAN') = (goods_loan_id IS NOT NULL)),
    CONSTRAINT chk_goods_return_cancel CHECK ((status = 'CANCELLED') = (cancelled_at IS NOT NULL))
);
COMMENT ON COLUMN sales.goods_return.stock_event_id IS 'NULL when no good piece of a stock model came back, so no stock moved.';
CREATE INDEX idx_goods_return_loan ON sales.goods_return (goods_loan_id) WHERE goods_loan_id IS NOT NULL;
CREATE INDEX idx_goods_return_ticket ON sales.goods_return (ticket_id) WHERE ticket_id IS NOT NULL;

CREATE TABLE sales.goods_return_line (
    goods_return_id    BIGINT        NOT NULL REFERENCES sales.goods_return (goods_return_id),
    line_no            SMALLINT      NOT NULL,
    goods_loan_line_id BIGINT        REFERENCES sales.goods_loan_line (goods_loan_line_id),
    stock_model_id     BIGINT        REFERENCES sales.stock_model (stock_model_id),
    item_code          TEXT,
    description        TEXT          NOT NULL,
    qty_good           NUMERIC(12,2) NOT NULL CHECK (qty_good >= 0),
    qty_damaged        NUMERIC(12,2) NOT NULL CHECK (qty_damaged >= 0),
    reason             TEXT          NOT NULL CHECK (btrim(reason) <> ''),
    PRIMARY KEY (goods_return_id, line_no),
    CONSTRAINT chk_goods_return_line_qty CHECK (qty_good + qty_damaged > 0)
);
CREATE INDEX idx_goods_return_line_loan_line ON sales.goods_return_line (goods_loan_line_id) WHERE goods_loan_line_id IS NOT NULL;
