package th.co.glr.hr.deliveryrequest;

import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;
import th.co.glr.hr.auth.UserPrincipal;
import th.co.glr.hr.common.ApiException;
import th.co.glr.hr.dealquotation.DealQuotationService;
import th.co.glr.hr.ticket.TicketRepository;
import th.co.glr.hr.ticket.TicketService;

/**
 * The steps that work on deal lines (import request drafts, stock declaration, procurement source, deposit notice draft)
 * need a confirmed order, and lines are copied from the quotation when it is confirmed. A step on a deal that is not
 * confirmed yet confirms the order from the deal's one approved direct quotation, and refuses with a message when there
 * is no single one to pick. {@link PrePortal} keeps the old deals; this never touches those.
 *
 * <p>Call it before any ticket row lock (the confirm takes the advisory lock, then the row). Never from
 * {@code TicketService} (it would close a Spring cycle through {@link DealQuotationService}) and never from a money path.
 * The caller has authorized {@code actor} for its own step.
 */
@Component
public class OrderAutoConfirm {
    static final String CONFIRM_FIRST = "ยืนยันคำสั่งซื้อที่หน้ารายละเอียดงานก่อน";
    static final String CONFIRM_FIRST_PICK = CONFIRM_FIRST + " (เลือกใบเสนอราคาที่ลูกค้าสั่งซื้อ)";

    private final TicketRepository tickets;
    private final DealQuotationService quotations;
    private final TicketService ticketService;

    public OrderAutoConfirm(TicketRepository tickets, DealQuotationService quotations, TicketService ticketService) {
        this.tickets = tickets;
        this.quotations = quotations;
        this.ticketService = ticketService;
    }

    /**
     * Returns the new deal line id by quotation line id for the lines this call created (empty when it did nothing):
     * before the confirm the ticket shows quotation lines as stand-ins, and the request that triggered the confirm
     * still carries those ids ({@link #remap}).
     */
    @Transactional
    public Map<Long, Long> ensureOrderConfirmed(long ticketId, UserPrincipal actor) {
        if (!needsConfirm(ticketId)) {
            return Map.of();
        }
        if (tickets.hasAcceptedPricingQuotation(ticketId)) {
            throw new ApiException(HttpStatus.CONFLICT, CONFIRM_FIRST);
        }
        List<Long> approved = tickets.approvedDirectQuotationIds(ticketId);
        if (approved.size() != 1) {
            throw new ApiException(HttpStatus.CONFLICT, CONFIRM_FIRST_PICK);
        }
        quotations.confirmOrderAuthorizedByCaller(approved.get(0), actor);
        ticketService.catchUpPayments(ticketId, actor); // money paid before the confirm, now that it is final
        return tickets.itemIdByQuotationItem(ticketId);
    }

    private boolean needsConfirm(long ticketId) {
        return tickets.findSummaryById(ticketId).orElseThrow().paymentStatus() == null
            && !tickets.hasItems(ticketId) && !tickets.isPrePortal(ticketId);
    }

    /** True when {@link #ensureOrderConfirmed} would confirm the order now. Read only, never throws for the refusal cases. */
    public boolean wouldConfirm(long ticketId) {
        return needsConfirm(ticketId) && !tickets.hasAcceptedPricingQuotation(ticketId)
            && tickets.approvedDirectQuotationIds(ticketId).size() == 1;
    }

    /** The new line id for a stand-in quotation line id; any other id stays as it is. */
    public static Long remap(Map<Long, Long> byQuotationItem, Long itemId) {
        return byQuotationItem.getOrDefault(itemId, itemId);
    }
}
