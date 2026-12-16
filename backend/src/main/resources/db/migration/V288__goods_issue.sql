-- ใบจ่ายสินค้า (goods issue paper, form F-WH-012(1)), spec 0027. A document only: nothing here touches delivered quantities,
-- stock, stage, invoices or commission. Issued by the warehouse manager from a job (tied to its delivery request) or with no job.
SET search_path TO sales;

-- The next number per month (GI-YYMM-NNNN). The counter only ever grows, so a cancelled number is never reused.
CREATE TABLE sales.goods_issue_counter (
    ym       CHAR(4)  PRIMARY KEY,
    last_seq INTEGER  NOT NULL CHECK (last_seq >= 0)
);

CREATE TABLE sales.goods_issue (
    goods_issue_id      BIGSERIAL    PRIMARY KEY,
    doc_number          TEXT         NOT NULL UNIQUE,
    delivery_request_id BIGINT       REFERENCES sales.delivery_request (delivery_request_id),
    ticket_id           BIGINT       REFERENCES sales.ticket (ticket_id),
    issued_on           DATE         NOT NULL,
    customer_name       TEXT,
    customer_tax_id     TEXT,
    customer_address    TEXT,
    contact_name        TEXT,
    project_ref         TEXT,
    qt_number           TEXT,
    salesperson_name    TEXT,
    invoice_number      TEXT,
    payment_terms       VARCHAR(12)  NOT NULL DEFAULT 'UNSPECIFIED' CHECK (payment_terms IN ('UNSPECIFIED', 'CASH', 'CREDIT')),
    credit_days         INTEGER      CHECK (credit_days IS NULL OR credit_days BETWEEN 1 AND 365),
    note                TEXT,
    net_amount          NUMERIC(14,2) NOT NULL,
    vat_amount          NUMERIC(14,2) NOT NULL,
    total_amount        NUMERIC(14,2) NOT NULL,
    status              VARCHAR(10)  NOT NULL DEFAULT 'ISSUED' CHECK (status IN ('ISSUED', 'CANCELLED')),
    issued_by           BIGINT       NOT NULL REFERENCES hr.employee (employee_id),
    issued_at           TIMESTAMPTZ  NOT NULL DEFAULT now(),
    cancelled_by        BIGINT       REFERENCES hr.employee (employee_id),
    cancelled_at        TIMESTAMPTZ,
    cancel_reason       TEXT,
    CONSTRAINT chk_goods_issue_job CHECK ((ticket_id IS NULL) = (delivery_request_id IS NULL)),
    CONSTRAINT chk_goods_issue_cancel CHECK ((status = 'CANCELLED') = (cancelled_at IS NOT NULL))
);
CREATE INDEX idx_goods_issue_request ON sales.goods_issue (delivery_request_id) WHERE delivery_request_id IS NOT NULL;
CREATE INDEX idx_goods_issue_issued_at ON sales.goods_issue (issued_at DESC);

CREATE TABLE sales.goods_issue_line (
    goods_issue_id BIGINT        NOT NULL REFERENCES sales.goods_issue (goods_issue_id) ON DELETE CASCADE,
    line_no        SMALLINT      NOT NULL,
    item_id        BIGINT,
    item_code      TEXT,
    description    TEXT          NOT NULL,
    boxes          NUMERIC(12,2) CHECK (boxes IS NULL OR boxes >= 0),
    qty_ordered    NUMERIC(12,2) NOT NULL CHECK (qty_ordered >= 0),
    qty_issued     NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (qty_issued >= 0),
    unit_price     NUMERIC(14,4) CHECK (unit_price IS NULL OR unit_price >= 0),
    pack_price     NUMERIC(14,2) CHECK (pack_price IS NULL OR pack_price >= 0),
    amount         NUMERIC(14,2) NOT NULL,
    line_note      TEXT,
    PRIMARY KEY (goods_issue_id, line_no),
    CONSTRAINT chk_goods_issue_line_qty CHECK (qty_issued <= qty_ordered)
);
