-- Errors from the staff's browsers, as a third kind of application event.
-- Owner ruling 2027-01-01: logs may leave the office, sensitive employee information may not. ops/onprem/ship-events.sh
-- sends logger, message_pattern, exception_type and stack_frames to AWS, so for a UI row ClientErrorService writes only
-- scrubbed values there. What the person was looking at, and who they are, goes in the new columns below.
ALTER TABLE hr.app_event DROP CONSTRAINT app_event_kind_check;
ALTER TABLE hr.app_event ADD CONSTRAINT app_event_kind_check CHECK (kind IN ('LOG', 'JOB', 'UI'));

ALTER TABLE hr.app_event
    ADD COLUMN page_path   TEXT,
    ADD COLUMN user_agent  TEXT,
    ADD COLUMN viewport    TEXT,
    ADD COLUMN app_version TEXT,
    ADD COLUMN employee_id BIGINT REFERENCES hr.employee(employee_id) ON DELETE SET NULL;

COMMENT ON COLUMN hr.app_event.logger IS
    'Logger name, the job for kind JOB, or the page route without its ids for kind UI (/tickets/:id). Sent to AWS: '
    'never store a real address or a value here.';
COMMENT ON COLUMN hr.app_event.page_path   IS 'kind UI: the real page address, without its query. Never send to AWS.';
COMMENT ON COLUMN hr.app_event.user_agent  IS 'kind UI: the browser. Never send to AWS.';
COMMENT ON COLUMN hr.app_event.viewport    IS 'kind UI: window size, such as 390x844. Never send to AWS.';
COMMENT ON COLUMN hr.app_event.app_version IS 'kind UI: the portal version that page was running. Digits and dots only.';
COMMENT ON COLUMN hr.app_event.employee_id IS 'kind UI: who was signed in. Never send to AWS.';

-- The error report attached to a แจ้งปัญหา request. The cleanup job deletes events after 90 days; the request stays.
ALTER TABLE hr.feedback_request
    ADD COLUMN error_event_id BIGINT REFERENCES hr.app_event(id) ON DELETE SET NULL;
CREATE INDEX idx_feedback_request_error_event ON hr.feedback_request (error_event_id) WHERE error_event_id IS NOT NULL;
