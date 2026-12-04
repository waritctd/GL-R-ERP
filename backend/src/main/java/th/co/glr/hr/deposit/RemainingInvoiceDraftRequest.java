package th.co.glr.hr.deposit;

import jakarta.validation.constraints.Size;
import java.time.LocalDate;
import java.util.List;

/** The STORED remaining invoice's own create/update body (GLA-99 step 2) — the same dialog fields
 * RemainingInvoiceDialog.jsx already collects for the stateless preview
 * (reference/depositReference/issueDate/note selection), now persisted. */
public record RemainingInvoiceDraftRequest(
    Long quotationId,
    @Size(max = 255) String reference,
    @Size(max = 255) String depositReference,
    LocalDate docDate,
    List<String> notes,
    // ผู้จัดทำ: the deal's owner, keyer or a sales manager; null keeps the stored preparer.
    Long preparerId,
    // เรียน choice (feedback #74), as DepositNoticeDraftRequest's; both null keeps what is stored (create: the default,
    // the เรียน chosen on the deal's notice for this quotation, else the quotation's customer, with the choice on top)
    Long addresseeCustomerId,
    Boolean addresseeReset,
    // feedback #88: the VAT-inclusive total the rep typed; null = computed (the dialog always sends the whole body)
    java.math.BigDecimal typedTotal,
    // spec 0007: bill this delivery round only (create only; a revision keeps it). It never changes what is owed.
    Long deliveryRequestId
) {
    public RemainingInvoiceDraftRequest(Long quotationId, String reference, String depositReference, LocalDate docDate,
                                        List<String> notes, Long preparerId, Long addresseeCustomerId, Boolean addresseeReset,
                                        java.math.BigDecimal typedTotal) {
        this(quotationId, reference, depositReference, docDate, notes, preparerId, addresseeCustomerId, addresseeReset,
            typedTotal, null);
    }

    IssueNames.Choice nameChoice() {
        return new IssueNames.Choice(addresseeCustomerId, addresseeReset);
    }

    /** Without a typed total (computed). */
    public RemainingInvoiceDraftRequest(Long quotationId, String reference, String depositReference, LocalDate docDate,
                                        List<String> notes, Long preparerId, Long addresseeCustomerId, Boolean addresseeReset) {
        this(quotationId, reference, depositReference, docDate, notes, preparerId, addresseeCustomerId, addresseeReset, (java.math.BigDecimal) null);
    }

    public RemainingInvoiceDraftRequest(Long quotationId, String reference, String depositReference,
                                        LocalDate docDate, List<String> notes) {
        this(quotationId, reference, depositReference, docDate, notes, null, null, null, null);
    }

    public RemainingInvoiceDraftRequest(Long quotationId, String reference, String depositReference,
                                        LocalDate docDate, List<String> notes, Long preparerId) {
        this(quotationId, reference, depositReference, docDate, notes, preparerId, null, null, (java.math.BigDecimal) null);
    }
}
