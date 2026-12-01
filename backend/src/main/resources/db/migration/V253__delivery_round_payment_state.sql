-- #85: the invoice issuer may record how the customer pays for a confirmed tax invoice. Record only: nothing reads it to
-- gate, to create a receipt or to move a payment status, due date or amount. NULL = not recorded.
ALTER TABLE sales.delivery_request
    ADD COLUMN payment_state VARCHAR(20),
    ADD CONSTRAINT chk_delivery_request_payment_state CHECK (payment_state IN ('PAID', 'AFTER_DELIVERY', 'BILLING'));
COMMENT ON COLUMN sales.delivery_request.payment_state IS
    'Issuer-recorded payment state of the confirmed invoice: PAID, AFTER_DELIVERY or BILLING. Informational only; cleared when the invoice is voided.';
