package th.co.glr.hr.ticket;

import jakarta.validation.Valid;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.math.BigDecimal;
import java.util.List;

/** A sales declaration of how much of each line can be supplied from stock. Not a reservation, despite the name, and it
 * moves no stock: real quantities live in the stock ledger ({@code th.co.glr.hr.stock.StockLedger}, spec 0031), and nothing
 * checks this number against it. Feature 55 decides what happens to the declared number. */
public record StockReservationRequest(
    @NotEmpty @Valid List<Line> lines
) {
    public record Line(
        @NotNull Long itemId,
        @NotNull @DecimalMin(value = "0.00") BigDecimal qtyFromStock,
        @Size(max = 2000) String note
    ) {}
}
