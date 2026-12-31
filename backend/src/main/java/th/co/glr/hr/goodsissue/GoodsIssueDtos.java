package th.co.glr.hr.goodsissue;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;

/** ใบจ่ายสินค้า (spec 0027). Prices are selling prices before VAT; the server computes every amount. */
public final class GoodsIssueDtos {
    private GoodsIssueDtos() {}

    public static final String ISSUED = "ISSUED";
    public static final String CANCELLED = "CANCELLED";

    /** One line as typed on the form, and as the prefill from a job. {@code unitPrice} blank means no price. */
    public record LineInput(Long itemId, String itemCode, String description, BigDecimal boxes, BigDecimal qtyOrdered,
                            BigDecimal qtyIssued, BigDecimal unitPrice, BigDecimal packPrice, String note) {}

    /** The editable body of a ใบจ่าย; also what the prefill from a job returns. */
    public record GoodsIssueRequest(Long deliveryRequestId, String customerName, String customerTaxId, String customerAddress,
                                    String contactName, String projectRef, String qtNumber, String salespersonName,
                                    String invoiceNumber, String paymentTerms, Integer creditDays, String note,
                                    List<LineInput> lines,
                                    /** Served by prefill only (an English job: no VAT). Ignored on issue, which decides itself. */
                                    Boolean vatFree) {
        public GoodsIssueRequest(Long deliveryRequestId, String customerName, String customerTaxId, String customerAddress,
                                 String contactName, String projectRef, String qtNumber, String salespersonName,
                                 String invoiceNumber, String paymentTerms, Integer creditDays, String note, List<LineInput> lines) {
            this(deliveryRequestId, customerName, customerTaxId, customerAddress, contactName, projectRef, qtNumber,
                salespersonName, invoiceNumber, paymentTerms, creditDays, note, lines, null);
        }
    }

    public record Line(int lineNo, Long itemId, String itemCode, String description, BigDecimal boxes, BigDecimal qtyOrdered,
                       BigDecimal qtyIssued, BigDecimal unitPrice, BigDecimal packPrice, BigDecimal amount, String note) {}

    public record GoodsIssueDto(long id, String docNumber, String status, Long deliveryRequestId, Long ticketId, String ticketCode,
                                LocalDate issuedOn, String customerName, String customerTaxId, String customerAddress,
                                String contactName, String projectRef, String qtNumber, String salespersonName,
                                String invoiceNumber, String paymentTerms, Integer creditDays, String note, List<Line> lines,
                                BigDecimal netAmount, BigDecimal vatAmount, BigDecimal totalAmount, String issuedByName,
                                Instant issuedAt, String cancelledByName, Instant cancelledAt, String cancelReason) {}

    public record Row(long id, String docNumber, String status, LocalDate issuedOn, String customerName, Long ticketId,
                      String ticketCode, Long deliveryRequestId, String invoiceNumber, BigDecimal totalAmount, String issuedByName) {}

    /** One page of the history: {@code total} is every paper the filters match, {@code page} counts from 0. */
    public record Page(List<Row> items, int total, int page, int size) {}

    /** A job the form may be started from (the picker): any sent request that is not cancelled, delivered ones included. */
    public record JobChoice(long requestId, long ticketId, String ticketCode, int roundNo, String customerName, String invoiceNumber,
                            String projectName, String status) {}

    public record CancelRequest(String reason) {}

    public record NextNumberRequest(Integer next) {}

    public record NextNumber(String yearMonth, int next) {}
}
