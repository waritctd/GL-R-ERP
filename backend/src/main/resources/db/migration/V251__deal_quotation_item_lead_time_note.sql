-- #76: optional free-text note printed in parentheses after an item's import lead time
-- (e.g. "ไม่รวมระยะเวลาผลิต"). NULL = no note, and the printed line is unchanged.
ALTER TABLE sales.quotation_item
    ADD COLUMN lead_time_note VARCHAR(200);
