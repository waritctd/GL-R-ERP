-- V307: photos and PDF files on a แจ้งปัญหา / ขอฟีเจอร์ request (spec 0035). Additive: one new table.
-- The bytes live on disk in the shared upload store; this table links them to the request. A request has
-- 0 to 5 files, and that limit is enforced in FeedbackService under the request's row lock, not here.
CREATE TABLE IF NOT EXISTS hr.feedback_file (
    feedback_file_id BIGSERIAL PRIMARY KEY,
    feedback_id      BIGINT NOT NULL REFERENCES hr.feedback_request(feedback_id),
    file_name        TEXT NOT NULL,
    file_path        TEXT NOT NULL,
    mime_type        TEXT NOT NULL CHECK (mime_type IN ('image/jpeg', 'image/png', 'application/pdf')),
    file_size        BIGINT NOT NULL CHECK (file_size > 0),
    uploaded_by      BIGINT NOT NULL REFERENCES hr.employee(employee_id),
    uploaded_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_feedback_file_feedback ON hr.feedback_file (feedback_id);
