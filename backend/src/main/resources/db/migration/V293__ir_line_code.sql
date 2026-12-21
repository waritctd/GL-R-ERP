-- Product codes on the import request (IR). Two needs, two tables.
--
-- sales.ir_line_code: the code typed for a deal line before (or after) its IR exists, and the request "ask import for this
-- code". It wins over the catalogue and quotation codes, so a correction by import also holds for the next IR. The line is
-- named by the quotation line it came from when there is one (a deal whose order is not confirmed has only those), else by the
-- deal line. No FK on either: an item edit replaces the deal lines, and TicketRepository moves the row along.
--
-- sales.import_request_item_code_edit: who changed the code of an IR line, when, and what it said before.
--
-- Forward only. Rollback: DROP TABLE sales.import_request_item_code_edit, sales.ir_line_code. No backfill.
CREATE TABLE sales.ir_line_code (
    ir_line_code_id   BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    ticket_id         BIGINT NOT NULL REFERENCES sales.ticket (ticket_id) ON DELETE CASCADE,
    ticket_item_id    BIGINT,
    quotation_item_id BIGINT,
    code              VARCHAR(255) CHECK (btrim(code) <> ''),
    code_by           BIGINT REFERENCES hr.employee (employee_id),
    code_at           TIMESTAMPTZ,
    asked_by          BIGINT REFERENCES hr.employee (employee_id),
    asked_at          TIMESTAMPTZ,
    CONSTRAINT chk_ir_line_code_one_line CHECK ((ticket_item_id IS NULL) <> (quotation_item_id IS NULL)),
    CONSTRAINT chk_ir_line_code_by CHECK ((code IS NULL) = (code_by IS NULL) AND (code IS NULL) = (code_at IS NULL)),
    CONSTRAINT chk_ir_line_code_asked CHECK ((asked_by IS NULL) = (asked_at IS NULL)),
    CONSTRAINT chk_ir_line_code_not_empty CHECK (code IS NOT NULL OR asked_at IS NOT NULL)
);

CREATE UNIQUE INDEX ux_ir_line_code_ticket_item ON sales.ir_line_code (ticket_item_id) WHERE ticket_item_id IS NOT NULL;
CREATE UNIQUE INDEX ux_ir_line_code_quotation_item ON sales.ir_line_code (quotation_item_id) WHERE quotation_item_id IS NOT NULL;
CREATE INDEX ix_ir_line_code_ticket ON sales.ir_line_code (ticket_id);

CREATE TABLE sales.import_request_item_code_edit (
    edit_id                BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    import_request_item_id BIGINT NOT NULL REFERENCES sales.import_request_item (import_request_item_id) ON DELETE CASCADE,
    old_code               VARCHAR(255) NOT NULL,
    new_code               VARCHAR(255) NOT NULL,
    edited_by              BIGINT NOT NULL REFERENCES hr.employee (employee_id),
    edited_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX ix_import_request_item_code_edit_item ON sales.import_request_item_code_edit (import_request_item_id);
