-- V266: where one delivery round goes and whom the driver calls (feedback #119). Sales fills them on the request sheet
-- while the round is DRAFT or RETURNED; the warehouse, the trip page and the driver read them. They belong to the round
-- only: editing them never changes the customer record.
--
-- delivery_address_source: which one-tap choice filled the text (INVOICE_ADDRESS = the tax invoice customer's address,
-- PREVIOUS_ROUND = an earlier round of the same job, TYPED = written by hand). "ลูกค้ามารับเอง" stays customer_pickup (V250).
-- delivery_contacts: a JSON array of {name, role, phone, contactId}, a snapshot taken when sales saves the round
-- (contactId points at customers.contact when the person was picked from the job's contacts, null when typed).
--
-- Rollback: ALTER TABLE sales.delivery_request DROP COLUMN delivery_address_source, DROP COLUMN delivery_address,
--           DROP COLUMN delivery_map_url, DROP COLUMN delivery_contacts;

ALTER TABLE sales.delivery_request
    ADD COLUMN delivery_address_source TEXT
        CONSTRAINT chk_delivery_request_delivery_address_source
        CHECK (delivery_address_source IN ('INVOICE_ADDRESS', 'PREVIOUS_ROUND', 'TYPED')),
    ADD COLUMN delivery_address  TEXT
        CONSTRAINT chk_delivery_request_delivery_address_length CHECK (char_length(delivery_address) <= 1000),
    ADD COLUMN delivery_map_url  TEXT
        CONSTRAINT chk_delivery_request_delivery_map_url_length CHECK (char_length(delivery_map_url) <= 1000),
    ADD COLUMN delivery_contacts JSONB
        CONSTRAINT chk_delivery_request_delivery_contacts_shape
        CHECK (jsonb_typeof(delivery_contacts) = 'array' AND jsonb_array_length(delivery_contacts) <= 10);
