package th.co.glr.hr.dealparty;

import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import th.co.glr.hr.auth.UserPrincipal;
import th.co.glr.hr.common.ApiException;
import th.co.glr.hr.pricingrequest.PricingRequestDtos.PricingRequestDetailDto;
import th.co.glr.hr.pricingrequest.PricingRequestRequests.CreatePricingRequestRequest;
import th.co.glr.hr.pricingrequest.PricingRequestService;
import th.co.glr.hr.ticket.DealOwnership;
import th.co.glr.hr.ticket.TicketRepository;

/**
 * A price request on a job whose order is already confirmed (owner ruling 2026-12-14): it opens a สั่งเพิ่ม order under
 * the job and puts the request there, in one transaction, so the confirmed order is never repriced and no empty order
 * is left behind when the request is refused. Who may: exactly who may do each half
 * ({@link DealPartyService#createAddOnOrder} and {@link PricingRequestService#createDraft}).
 */
@Service
public class AddOnPricingRequestService {

    private final DealPartyService dealParties;
    private final PricingRequestService pricingRequests;
    private final TicketRepository tickets;

    public AddOnPricingRequestService(DealPartyService dealParties, PricingRequestService pricingRequests,
                                      TicketRepository tickets) {
        this.dealParties = dealParties;
        this.pricingRequests = pricingRequests;
        this.tickets = tickets;
    }

    @Transactional
    public PricingRequestDetailDto create(long ticketId, CreatePricingRequestRequest request, UserPrincipal actor) {
        var source = tickets.findSummaryById(ticketId)
            .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "ไม่พบงาน"));
        // Who may, before anything about the job is told: the same rule as DealPartyService#createAddOnOrder.
        if (!(DealOwnership.isOwnerOrKeyer(source, actor.id()) || tickets.holdsAllSalesDocumentsGrant(actor))) {
            throw new ApiException(HttpStatus.FORBIDDEN, "ไม่มีสิทธิ์เปิดออเดอร์เพิ่มในงานนี้");
        }
        // Root first, then the source: the lock order of DealPartyService#createAddOnOrder, taken here so two
        // sends of one form queue up and the second one finds the first one's request below.
        long rootId = "ADD_ON".equals(source.childKind()) && source.parentTicketId() != null
            ? source.parentTicketId() : ticketId;
        if (rootId != ticketId) {
            tickets.lockTicketForUpdate(rootId);
        }
        tickets.lockTicketForUpdate(ticketId);
        // A retry of a call that already went through returns that request: never a second order.
        var earlier = pricingRequests.findOwnByClientRequestId(request.clientRequestId(), actor);
        if (earlier.isPresent()) {
            var home = tickets.findSummaryById(earlier.get().summary().ticketId()).orElse(null);
            if (home == null || !"ADD_ON".equals(home.childKind()) || !Long.valueOf(rootId).equals(home.parentTicketId())) {
                throw new ApiException(HttpStatus.CONFLICT, "clientRequestId นี้ถูกใช้ไปแล้วกับงานอื่น");
            }
            return earlier.get();
        }
        if (source.paymentStatus() == null) {
            throw new ApiException(HttpStatus.CONFLICT,
                "งานนี้ลูกค้ายังไม่ยืนยันคำสั่งซื้อ สร้างคำขอราคาในงานนี้ได้เลย ไม่ต้องเปิดออเดอร์เพิ่ม");
        }
        var addOn = dealParties.createAddOnOrder(ticketId, actor, true);
        return pricingRequests.createDraft(addOn.ticketId(), request, actor);
    }
}
