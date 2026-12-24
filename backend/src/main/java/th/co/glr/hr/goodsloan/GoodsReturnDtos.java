package th.co.glr.hr.goodsloan;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

/** The shapes of ใบรับคืนสินค้า (spec 0032). Good pieces raise the stock; damaged ones count as returned and do not. */
public final class GoodsReturnDtos {
    private GoodsReturnDtos() {}

    public static final String LOAN = "LOAN";
    public static final String PILE = "PILE";
    public static final String CUSTOMER = "CUSTOMER";

    /** From a loan only {@code goodsLoanLineId}, the quantities and the reason count: the rest is copied from the loan line. */
    public record LineInput(Long goodsLoanLineId, Long stockModelId, String itemCode, String description, BigDecimal qtyGood,
                            BigDecimal qtyDamaged, String reason) {}

    public record ReturnRequest(UUID clientKey, String source, Long loanId, Long ticketId, String customerCode,
                                String customerName, String address, String contactName, String returnedByName,
                                Long stockPlaceId, LocalDate returnedOn, String note, List<LineInput> lines) {}

    /** {@code qtyAtPlace}: what the model has at the paper's place now, for the manager only (the warning before a cancel). */
    public record Line(int lineNo, Long goodsLoanLineId, Long stockModelId, String itemCode, String description,
                       BigDecimal qtyGood, BigDecimal qtyDamaged, String reason, BigDecimal qtyAtPlace) {}

    public record ReturnDto(long id, String docNumber, String status, String source, Long loanId, String loanNumber, Long ticketId,
                            String ticketCode, String customerCode, String customerName, String address, String contactName,
                            String returnedByName, long stockPlaceId, String placeName, LocalDate returnedOn, String note,
                            List<Line> lines, BigDecimal qtyGood, BigDecimal qtyDamaged, String issuedByName, Instant issuedAt,
                            String cancelledByName, Instant cancelledAt, String cancelReason) {}

    /** {@code goodsLoan} is the loan as it stands after the save; null when the return has no loan. */
    public record ReturnSaved(ReturnDto goodsReturn, GoodsLoanDtos.LoanDto goodsLoan, List<GoodsLoanDtos.StockWarning> warnings) {}

    /** qtyStocked = the good pieces that went into stock: a typed in item is good but never does. */
    public record Row(long id, String docNumber, String status, String source, LocalDate returnedOn, Long loanId, String loanNumber,
                      String customerName, Long ticketId, String ticketCode, BigDecimal qtyGood, BigDecimal qtyDamaged, BigDecimal qtyStocked) {}

    public record Page(List<Row> items, int total, int page, int size) {}
}
