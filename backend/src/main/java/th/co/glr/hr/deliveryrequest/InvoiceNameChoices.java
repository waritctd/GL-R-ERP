package th.co.glr.hr.deliveryrequest;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import th.co.glr.hr.deliveryrequest.DeliveryRequestDtos.InvoiceNameChoice;
import th.co.glr.hr.deposit.DepositNoticeService;
import th.co.glr.hr.ticket.TicketSummaryDto;

/** The names already on a job, offered in one tap for its tax invoice (spec 0014) and for its AI (spec 0038). */
public final class InvoiceNameChoices {
    private InvoiceNameChoices() {}

    /**
     * In this order, each customer once: the job's customer, then per quotation its buyer and the newest issued deposit
     * notice's เรียน, then another round's pick. A delivery round passes its one quotation and its own id; a slip passes
     * every approved quotation and no round.
     */
    public static List<InvoiceNameChoice> of(DeliveryRequestRepository rounds, DepositNoticeService depositNotices,
                                             TicketSummaryDto s, List<String> quotationNumbers, long exceptRoundId) {
        Map<Long, String> ids = new LinkedHashMap<>();
        java.util.function.BiConsumer<Long, String> offer = (id, source) -> {
            if (id != null) {
                ids.putIfAbsent(id, source);
            }
        };
        offer.accept(s.customerId(), "DEAL");
        for (String quotationNumber : quotationNumbers) {
            Long party = depositNotices.quotationPartyCustomerId(s.id(), quotationNumber).orElse(null);
            offer.accept(party, "QUOTATION");
            for (var addressee : rounds.issuedNoticeAddressee(s.id(), quotationNumber)) {
                offer.accept(addressee.orElse(party), "DEPOSIT_NOTICE");
            }
        }
        offer.accept(rounds.previousInvoiceCustomer(s.id(), exceptRoundId).orElse(null), "PREVIOUS_ROUND");
        return ids.entrySet().stream().flatMap(e -> depositNotices.listedBuyer(e.getKey()).stream()
            .map(b -> new InvoiceNameChoice(e.getKey(), b.name(), e.getValue()))).toList();
    }
}
