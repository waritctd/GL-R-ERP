package th.co.glr.hr.goodsloan;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

/** The shapes of ใบยืมสินค้า (spec 0032). Quantities are in แผ่น. */
public final class GoodsLoanDtos {
    private GoodsLoanDtos() {}

    public static final String ISSUED = "ISSUED";
    public static final String WRITTEN_OFF = "WRITTEN_OFF";
    public static final String CANCELLED = "CANCELLED";

    /** What people see. Worked out from the papers, never stored. */
    public enum State {
        OUT, OVERDUE, RETURNED, WRITTEN_OFF, CANCELLED;

        static State of(String status, BigDecimal out, int daysLate) {
            if (GoodsLoanDtos.CANCELLED.equals(status)) {
                return CANCELLED;
            }
            if (GoodsLoanDtos.WRITTEN_OFF.equals(status)) {
                return WRITTEN_OFF;
            }
            return out.signum() == 0 ? RETURNED : daysLate > 0 ? OVERDUE : OUT;
        }
    }

    public record LineInput(Long stockModelId, String itemCode, String description, BigDecimal qtyRequested, BigDecimal qtyLent,
                            BigDecimal unitPrice, String note) {}

    /** {@code clientKey} is made once when the form opens, so sending again makes no second paper. */
    public record LoanRequest(UUID clientKey, Long ticketId, Long borrowerId, String borrowerPhone, String holderKind,
                              String customerCode, String holderName, String address, String contactName, String qtNumber,
                              String reference, Long stockPlaceId, LocalDate loanedOn, LocalDate dueOn, String note,
                              List<LineInput> lines) {}

    public record ExtendRequest(LocalDate dueOn, String reason) {}

    /** {@code expectedOut}: what the manager saw as still out, so a return saved meanwhile is not closed over. */
    public record WriteOffRequest(String kind, String reason, BigDecimal expectedOut) {}

    public record ReasonRequest(String reason) {}

    public record NextNumber(String prefix, String yearMonth, int next) {}

    public record Line(long id, int lineNo, Long stockModelId, String itemCode, String description, BigDecimal qtyRequested,
                       BigDecimal qtyLent, BigDecimal unitPrice, BigDecimal amount, String note, BigDecimal qtyReturned,
                       BigDecimal qtyClosed, BigDecimal qtyOut) {}

    /** One thing that happened, newest first. {@code kind}: ISSUED, EXTENDED, WRITTEN_OFF, REOPENED, RETURNED, RETURN_CANCELLED, CANCELLED. */
    public record HistoryRow(String kind, Instant at, String actorName, String reason, BigDecimal qty, LocalDate oldDueOn,
                             LocalDate newDueOn, String writeOffKind, Long returnId, String returnNumber, String placeName,
                             BigDecimal stockDelta) {}

    public record LoanDto(long id, String docNumber, String status, State state, int daysLate, Long ticketId, String ticketCode,
                          long borrowerId, String borrowerName, String borrowerPhone, String holderKind, String customerCode,
                          String holderName, String address, String contactName, String qtNumber, String reference,
                          long stockPlaceId, String placeName, LocalDate loanedOn, LocalDate originalDueOn, LocalDate dueOn,
                          String note, List<Line> lines, BigDecimal qtyLent, BigDecimal qtyReturned, BigDecimal qtyClosed,
                          BigDecimal qtyOut, BigDecimal netAmount, BigDecimal vatAmount, BigDecimal totalAmount,
                          boolean hasActiveReturn, List<HistoryRow> history, String issuedByName, Instant issuedAt,
                          String cancelledByName, Instant cancelledAt, String cancelReason) {}

    /** A model that stands below zero at the paper's place after the save. Never an error (owner ruling 14). */
    public record StockWarning(long stockModelId, String itemCode, String name, String placeName, BigDecimal onHand) {}

    public record LoanSaved(LoanDto goodsLoan, List<StockWarning> warnings) {}

    public record Row(long id, String docNumber, State state, LocalDate loanedOn, String borrowerName, String holderKind,
                      String holderName, Long ticketId, String ticketCode, int lineCount, BigDecimal qtyLent,
                      BigDecimal qtyReturned, BigDecimal qtyOut, LocalDate dueOn, int daysLate) {}

    /** {@code outCount} and {@code overdueCount} cover everything the reader may see, whatever the search and the dates say. */
    public record Page(List<Row> items, int total, int page, int size, int outCount, int overdueCount) {}

    public record JobChoice(long ticketId, String ticketCode, String projectName, String customerCode, String customerName,
                            String address, String contactName, String qtNumber, String invoiceNumber) {}

    public record BorrowerChoice(long id, String name, String phone) {}

    public record PlaceChoice(long id, String name, String kind) {}

    public record ModelChoice(long id, String code, String name, String sizeLabel, BigDecimal qtyAtPlace) {}
}
