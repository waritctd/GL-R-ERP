package th.co.glr.hr.ticket;

import java.time.Instant;

/** What the database says about one job, as far as the path needs. A null time means "not yet". No amounts. */
public record JobPathFacts(
    String salesStage, String lifecycle, String depositPolicy, String paymentStatus, Instant createdAt, String createdByName,
    boolean hasPricingRequest, Instant pricingDoneAt, String pricingDoneByName,
    Instant quoteDoneAt, String quoteDoneByName,
    Instant orderConfirmedAt, String orderConfirmedByName,
    Instant depositNoticeAt, String depositNoticeByName,
    Instant depositSlipAt, String depositSlipByName,
    Instant depositExpressAt, String depositExpressByName,
    Instant depositReceivedAt, String depositReceivedByName,
    boolean hasImportRequest, Instant goodsReceivedAt, String goodsReceivedByName,
    Instant remainingInvoiceAt, String remainingInvoiceByName,
    Instant roundRequestedAt, String roundRequestedByName,
    Instant roundCheckedAt, String roundCheckedByName,
    Instant taxInvoiceAt, String taxInvoiceByName,
    Instant deliveredAt, String deliveredByName,
    Instant proofAt, String proofByName,
    Instant balanceReceivedAt, String balanceReceivedByName,
    Instant balanceExpressAt, String balanceExpressByName,
    Instant closedAt, String closedByName,
    boolean depositAiAwaiting, boolean remainingAiAwaiting, boolean sourceUndecided) {
}
