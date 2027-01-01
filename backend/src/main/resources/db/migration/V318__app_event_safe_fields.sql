-- Two fields of an application event that may leave the office (ops/onprem/ship-events.sh sends them to AWS).
-- Owner ruling 2027-01-01: logs may leave, sensitive employee information may not. The message and the exception
-- message can hold a name, a salary or an ID number, so they stay here. These two hold code only.
ALTER TABLE hr.app_event
    ADD COLUMN message_pattern TEXT,
    ADD COLUMN stack_frames    TEXT;

COMMENT ON COLUMN hr.app_event.message_pattern IS
    'The log template before its values are filled in, such as "Could not pay {}". Only for log calls in our own '
    'code: libraries often build the whole text first, so theirs stays NULL. Sent to AWS: never store a value here.';

COMMENT ON COLUMN hr.app_event.stack_frames IS
    'Stack frames of the exception and "Caused by: <class name>" lines, without any exception message. '
    'Sent to AWS: never store a value here. The API does not return it.';
