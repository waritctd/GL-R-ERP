package th.co.glr.hr.stock;

/** Why stock changed. The sign and the need for a reason belong to the type (spec 0031); the database checks the same list. */
public enum StockEventType {
    OPENING(Sign.EITHER, true),
    RECEIPT(Sign.PLUS, false),
    RECEIPT_CORRECTION(Sign.EITHER, true),
    DELIVERY(Sign.MINUS, false),
    LOAN_OUT(Sign.MINUS, false),
    LOAN_RETURN(Sign.PLUS, false),
    RETURN(Sign.PLUS, true),
    TRANSFER(Sign.BALANCED, true),
    BREAKAGE(Sign.MINUS, true),
    SAMPLE_CUT(Sign.MINUS, true),
    SHOWROOM(Sign.MINUS, true),
    CONSIGN_SALE(Sign.MINUS, false),
    COUNT(Sign.EITHER, false),
    /** Written only by {@link StockLedger#reverse}. */
    REVERSAL(Sign.EITHER, true);

    /** BALANCED: two places per model that add up to 0. */
    enum Sign { PLUS, MINUS, EITHER, BALANCED }

    final Sign sign;
    final boolean reasonRequired;

    StockEventType(Sign sign, boolean reasonRequired) {
        this.sign = sign;
        this.reasonRequired = reasonRequired;
    }
}
